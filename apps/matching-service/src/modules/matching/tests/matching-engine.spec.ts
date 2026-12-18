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

  it('should diversify recommendations using MMR reranking when multiple products share identical tags', () => {
    const momRecipient: RecipientProfileData = {
      id: 5,
      name: 'Mẹ',
      relationship: 'mother',
      interestSlugs: ['tra-thao-moc', 'cham-soc-suc-khoe'],
      avoidSlugs: [],
    };

    const duplicateCategoryCandidates: CandidateProduct[] = [
      {
        id: 1,
        name: 'Trà Đông Trùng Hạ Thảo A',
        price: 300000,
        tagSlugs: ['tra-thao-moc', 'cham-soc-suc-khoe', 'me'],
        meaningSlugs: ['suc-khoe'],
        rating: 5.0,
      },
      {
        id: 2,
        name: 'Trà Thảo Mộc Dưỡng Nhan B',
        price: 280000,
        tagSlugs: ['tra-thao-moc', 'cham-soc-suc-khoe', 'me'],
        meaningSlugs: ['suc-khoe'],
        rating: 4.9,
      },
      {
        id: 3,
        name: 'Chậu Ngâm Chân Massage Dưỡng Sinh',
        price: 350000,
        tagSlugs: ['do-gia-dung', 'me'],
        meaningSlugs: ['suc-khoe'],
        rating: 4.8,
      },
    ];

    const results = service.scoreAndRank(
      duplicateCategoryCandidates,
      momRecipient,
      {
        occasionSlug: 'sinh-nhat',
        relationship: 'mother',
        meaningSlugs: ['suc-khoe'],
        budgetMin: 100000,
        budgetMax: 500000,
      },
    );

    // Rank 1 là Trà A (điểm cao nhất)
    expect(results[0].productId).toBe(1);
    // Rank 2 được MMR đẩy Chậu ngâm chân (id: 3) lên trước Trà B (id: 2) để đa dạng hóa danh mục
    expect(results[1].productId).toBe(3);
    expect(results[2].productId).toBe(2);
  });

  it('should strictly exclude male products (e.g. Nuoc hoa nam) and intimate items when recipient is female in new dating stage', () => {
    const girlfriendRecipient: RecipientProfileData = {
      id: 10,
      name: 'Người yêu',
      relationship: 'lover',
      gender: 'FEMALE',
      relationshipStage: 'NEW_DATING',
      interestSlugs: ['my-pham', 'nen-thom'],
      avoidSlugs: [],
    };

    const mixedCandidates: CandidateProduct[] = [
      {
        id: 247,
        name: 'Nước hoa nam Bl.eu mạnh mẽ và cuốn hút, sang trọng',
        price: 480000,
        targetGender: 'MALE',
        tagSlugs: ['my-pham', 'nguoi-yeu', 'sinh-nhat'],
        meaningSlugs: ['yeu-thuong'],
        rating: 4.95,
      },
      {
        id: 999,
        name: 'Set đồ lót ren quyến rũ gợi cảm',
        price: 350000,
        targetGender: 'FEMALE',
        tagSlugs: ['noi-y', 'nguoi-yeu'],
        meaningSlugs: ['yeu-thuong'],
      },
      {
        id: 101,
        name: 'Set Nến Thơm Tinh Dầu Cao Cấp Mùi Hương Thư Giãn',
        price: 320000,
        targetGender: 'UNISEX',
        tagSlugs: ['nen-thom', 'nguoi-yeu'],
        meaningSlugs: ['yeu-thuong'],
        rating: 4.9,
      },
      {
        id: 102,
        name: 'Son Dưỡng Môi Thuần Chay Dịu Nhẹ',
        price: 250000,
        targetGender: 'FEMALE',
        tagSlugs: ['my-pham', 'nguoi-yeu'],
        meaningSlugs: ['yeu-thuong'],
        rating: 4.85,
      },
    ];

    const results = service.scoreAndRank(mixedCandidates, girlfriendRecipient, {
      occasionSlug: 'sinh-nhat',
      relationship: 'lover',
      gender: 'FEMALE',
      relationshipStage: 'NEW_DATING',
      meaningSlugs: ['yeu-thuong'],
      budgetMin: 100000,
      budgetMax: 500000,
    });

    const productIds = results.map((r) => r.productId);
    // Chặn hoàn toàn nước hoa nam (targetGender: MALE)
    expect(productIds).not.toContain(247);
    // Chặn đồ lót / nội y nhạy cảm vì giai đoạn "Mới quen" (NEW_DATING)
    expect(productIds).not.toContain(999);
    // Gợi ý nến thơm tinh tế và son dưỡng nhẹ nhàng
    expect(productIds).toContain(101);
    expect(productIds).toContain(102);
    // Nến thơm nhận boost newDatingSafeBoost và lên Top 1
    expect(results[0].productId).toBe(101);
  });

  it('should normalize Recipient Form slugs (tra, gom-su, lam-dep), filter avoidNotes keywords, and apply budgetMin penalty & ageGroup bonus', () => {
    const recipientWithFormSlugs: RecipientProfileData = {
      id: 21,
      name: 'Bà Ngoại',
      relationship: 'relative',
      ageGroup: 'over_60',
      interestSlugs: ['tra', 'gom-su'],
      avoidSlugs: ['nuoc-hoa', 'do-ngot'],
      avoidNotes: 'không dùng cà phê',
      notes: 'Thích decor ấm trà cổ điển tĩnh tâm buổi sáng',
    };

    const items: CandidateProduct[] = [
      {
        id: 301,
        name: 'Bộ Ấm Trà Gốm Sứ Cổ Điển & Trà Thảo Mộc',
        description: 'Hộp quà ấm trà thủ công gốm sứ Bát Tràng',
        price: 680000,
        tagSlugs: ['tra-thao-moc', 'thu-cong', 'sinh-nhat'],
        meaningSlugs: ['suc-khoe'],
        rating: 4.9,
        reviewCount: 45,
      },
      {
        id: 302,
        name: 'Set Nước Hoa Hương Hoa Nhài Cao Cấp',
        description: 'Perfume hương thơm nồng nàn',
        price: 700000,
        tagSlugs: ['my-pham', 'sinh-nhat'],
        meaningSlugs: ['yeu-thuong'],
        rating: 4.9,
        reviewCount: 80,
      },
      {
        id: 303,
        name: 'Bánh Kẹo Socola Ngọt Nhập Khẩu',
        price: 550000,
        tagSlugs: ['do-an-vat', 'sinh-nhat'],
        meaningSlugs: ['yeu-thuong'],
        rating: 4.8,
        reviewCount: 40,
      },
      {
        id: 304,
        name: 'Ly Trà Nhỏ Tiện Lợi',
        price: 120000,
        tagSlugs: ['do-gia-dung', 'sinh-nhat'],
        meaningSlugs: ['suc-khoe'],
        rating: 4.8,
        reviewCount: 30,
      },
    ];

    const results = service.scoreAndRank(items, recipientWithFormSlugs, {
      occasionSlug: 'valentine',
      relationship: 'relative',
      meaningSlugs: ['suc-khoe'],
      budgetMin: 500000,
      budgetMax: 900000,
      ageGroup: 'over_60',
    });

    const ids = results.map((r) => r.productId);
    expect(ids).toContain(301);
    expect(ids).not.toContain(302);
    expect(ids).not.toContain(303);

    const topItem = results.find((r) => r.productId === 301)!;
    const cheapItem = results.find((r) => r.productId === 304)!;
    expect(topItem.tierMatched).toBe(1);
    expect(topItem.scoreBreakdown.ageAffinity).toBeGreaterThan(0);
    expect(topItem.scoreBreakdown.vectorSimilarity).toBeGreaterThan(0);
    expect(cheapItem.scoreBreakdown.budgetMinPenalty).toBeLessThan(0);
  });

  it('should NOT treat lover anniversary (ky-niem) as retirement/teacher formal occasion', () => {
    const loverRecipient: RecipientProfileData = {
      id: 21,
      name: 'Kỳ',
      relationship: 'lover',
      interestSlugs: ['nen-thom', 'trang-suc'],
      avoidSlugs: [],
    };

    const candidates: CandidateProduct[] = [
      {
        id: 401,
        name: 'Dây chuyền trái tim cặp đôi bạc tinh tế',
        price: 450000,
        tagSlugs: ['trang-suc', 'ky-niem', 'nguoi-yeu'],
        meaningSlugs: ['yeu-thuong'],
        rating: 4.9,
      },
      {
        id: 402,
        name: 'Bộ ấm trà tri ân thầy cô 20/11',
        price: 420000,
        tagSlugs: ['tra-thao-moc', '20-11'],
        meaningSlugs: ['biet-on'],
        rating: 4.8,
      },
    ];

    const results = service.scoreAndRank(candidates, loverRecipient, {
      occasionSlug: 'ky-niem',
      relationship: 'lover',
      meaningSlugs: ['yeu-thuong'],
      tone: 'romantic',
      budgetMin: 200000,
      budgetMax: 600000,
    });

    const coupleGift = results.find((r) => r.productId === 401);
    const teacherGift = results.find((r) => r.productId === 402);

    expect(coupleGift).toBeDefined();
    expect(teacherGift?.scoreBreakdown.teacherBonus).toBeUndefined();
    expect(results[0].productId).toBe(401);
  });

  it('should resolve primaryCategory from INTEREST slug even when location, age, relationship, or extended occasion tags appear first', () => {
    const recipient: RecipientProfileData = {
      id: 31,
      name: 'Minh Anh',
      relationship: 'lover',
      interestSlugs: ['nuoc-hoa', 'cong-nghe'],
      avoidSlugs: [],
    };

    const candidates: CandidateProduct[] = [
      {
        id: 501,
        name: 'Nước hoa chính hãng mùi hương dịu nhẹ',
        price: 850000,
        tagSlugs: [
          'tp-hcm',
          'ha-noi',
          '18_25',
          'valentine',
          'thay-co',
          'my-pham',
          'nuoc-hoa',
          'nguoi-yeu',
        ],
        meaningSlugs: ['yeu-thuong'],
        rating: 4.9,
      },
      {
        id: 502,
        name: 'Tai nghe Bluetooth không dây cao cấp',
        price: 780000,
        tagSlugs: [
          'da-nang',
          '26_35',
          'tot-nghiep',
          'phu-kien',
          'cong-nghe',
          'ban-be',
        ],
        meaningSlugs: ['chuc-mung'],
        rating: 4.8,
      },
    ];

    const results = service.scoreAndRank(candidates, recipient, {
      occasionSlug: 'valentine',
      relationship: 'lover',
      meaningSlugs: ['yeu-thuong'],
      tone: 'romantic',
      ageGroup: '18_25',
      giftStyle: 'self_care',
      budgetMin: 400000,
      budgetMax: 1200000,
    });

    const perfume = results.find((r) => r.productId === 501);
    const gadget = results.find((r) => r.productId === 502);

    expect(perfume?.primaryCategory).toBe('my-pham');
    expect(perfume?.tierMatched).toBe(1);
    expect(perfume?.scoreBreakdown.toneBoost).toBeGreaterThan(0);
    expect(perfume?.scoreBreakdown.styleCloseness).toBeGreaterThan(0);

    expect(gadget?.primaryCategory).toBe('phu-kien');
    expect(gadget?.tierMatched).toBe(1);
    expect(gadget?.scoreBreakdown.ageAffinity).toBeGreaterThan(0);
  });

  it('should reward extended INTEREST categories across formal, child, and senior age-affinity rules', () => {
    const seniorRecipient: RecipientProfileData = {
      id: 32,
      name: 'Bố',
      relationship: 'father',
      gender: 'male',
      interestSlugs: ['gio-qua-trai-cay', 'dac-san-vung-mien'],
      avoidSlugs: [],
    };

    const candidates: CandidateProduct[] = [
      {
        id: 601,
        name: 'Giỏ quà trái cây nhập khẩu cao cấp Klever Fruits',
        price: 1250000,
        tagSlugs: [
          'cham-soc-suc-khoe',
          'gio-qua-trai-cay',
          'bo',
          'tet',
          '46_60',
          'ha-noi',
        ],
        meaningSlugs: ['suc-khoe', 'biet-on'],
        rating: 4.9,
      },
      {
        id: 602,
        name: 'Boardgame xếp hình giải trí nhóm bạn',
        price: 320000,
        tagSlugs: ['phu-kien', 'do-choi-boardgame', 'ban-be', 'sinh-nhat'],
        meaningSlugs: ['chuc-mung'],
        rating: 4.7,
      },
    ];

    const results = service.scoreAndRank(candidates, seniorRecipient, {
      occasionSlug: 'tet',
      relationship: 'father',
      meaningSlugs: ['suc-khoe'],
      tone: 'formal',
      ageGroup: 'over_60',
      giftStyle: 'self_care',
      budgetMin: 500000,
      budgetMax: 1500000,
    });

    const basket = results.find((r) => r.productId === 601);
    expect(basket).toBeDefined();
    expect(basket?.primaryCategory).toBe('cham-soc-suc-khoe');
    expect(basket?.tierMatched).toBe(1);
    expect(basket?.scoreBreakdown.toneBoost).toBeGreaterThan(0);
    expect(basket?.scoreBreakdown.ageAffinity).toBeGreaterThan(0);
    expect(basket?.scoreBreakdown.styleCloseness).toBeGreaterThan(0);
  });

  it('should propagate multi-image gallery arrays onto scored recommendations', () => {
    const recipient: RecipientProfileData = {
      id: 33,
      name: 'Lan',
      relationship: 'friend',
      interestSlugs: ['nen-thom'],
      avoidSlugs: [],
    };
    const gallery = [
      'https://cdn.shopify.com/img-1.jpg',
      'https://cdn.shopify.com/img-2.jpg',
      'https://cdn.shopify.com/img-3.jpg',
    ];
    const results = service.scoreAndRank(
      [
        {
          id: 701,
          name: 'Nến Thơm Tinh Dầu Quà Tặng',
          price: 350000,
          thumbnailUrl: gallery[0],
          images: gallery,
          tagSlugs: ['nen-thom', 'ban-be', 'sinh-nhat'],
          meaningSlugs: ['binh-an'],
          rating: 4.9,
        },
      ],
      recipient,
      {
        occasionSlug: 'sinh-nhat',
        relationship: 'friend',
        meaningSlugs: ['binh-an'],
        budgetMin: 200000,
        budgetMax: 500000,
      },
    );

    expect(results[0]?.images).toEqual(gallery);
  });

  it('should select up to 15 diverse items quickly from a large candidate pool using O(K*N) MMR', () => {
    const recipient: RecipientProfileData = {
      id: 44,
      name: 'Minh',
      relationship: 'friend',
      interestSlugs: ['nen-thom', 'thu-cong', 'do-da', 'tra-thao-moc'],
      avoidSlugs: [],
    };
    const tagPool = [
      'nen-thom',
      'thu-cong',
      'do-da',
      'tra-thao-moc',
      'phu-kien',
    ];
    const candidates: CandidateProduct[] = Array.from(
      { length: 600 },
      (_, idx) => ({
        id: 1000 + idx,
        name: `Sản phẩm mẫu #${idx}`,
        price: 300000 + (idx % 10) * 20000,
        tagSlugs: [tagPool[idx % tagPool.length], 'ban-be', 'sinh-nhat'],
        meaningSlugs: ['chuc-mung'],
        rating: 4.8,
        reviewCount: 50,
        clickCount: 600 - idx,
      }),
    );

    const start = Date.now();
    const results = service.scoreAndRank(candidates, recipient, {
      occasionSlug: 'sinh-nhat',
      relationship: 'friend',
      meaningSlugs: ['chuc-mung'],
      budgetMin: 200000,
      budgetMax: 600000,
    });
    const elapsedMs = Date.now() - start;

    expect(results).toHaveLength(15);
    expect(elapsedMs).toBeLessThan(200);
    const categories = new Set(
      results.slice(0, 5).map((r) => r.primaryCategory),
    );
    expect(categories.size).toBeGreaterThanOrEqual(3);
  });
});
