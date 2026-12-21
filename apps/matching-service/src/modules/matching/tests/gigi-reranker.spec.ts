import { ConfigService } from '@nestjs/config';
import { GigiRerankerService } from '../services/gigi-reranker.service';
import { ScoredRecommendation } from '../services/matching-engine.service';

describe('GigiRerankerService (Tier 3 Hybrid AI)', () => {
  const sampleCandidates: ScoredRecommendation[] = [
    {
      productId: 101,
      productName: 'Nến Thơm Tinh Dầu Oải Hương',
      price: 380000,
      rating: 4.9,
      reviewCount: 150,
      primaryCategory: 'nen-thom',
      thumbnailUrl: 'https://img/1.jpg',
      affiliateUrl: 'https://shopee.vn/1',
      matchScore: 9.2,
      tierMatched: 1,
      scoreBreakdown: { interest: 3.0 },
      matchReasons: ['Khớp sở thích thư giãn'],
      meaningStatement: 'Thư giãn nhẹ nhàng',
      rankOrder: 1,
    },
    {
      productId: 102,
      productName: 'Bình Giữ Nhiệt In Khắc Tên',
      price: 250000,
      rating: 4.9,
      reviewCount: 320,
      primaryCategory: 'do-gia-dung',
      thumbnailUrl: 'https://img/2.jpg',
      affiliateUrl: 'https://shopee.vn/2',
      matchScore: 8.7,
      tierMatched: 1,
      scoreBreakdown: { budget: 1.2 },
      matchReasons: ['Thiết thực dùng mỗi ngày'],
      meaningStatement: 'Tiện dụng',
      rankOrder: 2,
    },
    {
      productId: 103,
      productName: 'Set Quà Khăn Lụa & Trà Hoa Cao Cấp',
      price: 780000,
      rating: 4.8,
      reviewCount: 90,
      primaryCategory: 'thu-cong',
      thumbnailUrl: 'https://img/3.jpg',
      affiliateUrl: 'https://shopee.vn/3',
      matchScore: 8.5,
      tierMatched: 1,
      scoreBreakdown: { budgetProximity: 1.0 },
      matchReasons: ['Hộp quà sang trọng'],
      meaningStatement: 'Sang trọng',
      rankOrder: 3,
    },
  ];

  const context = {
    recipientName: 'Lan',
    relationship: 'lover',
    occasionSlug: 'ky-niem',
    budgetMin: 200000,
    budgetMax: 900000,
    interests: ['nen-thom', 'thu-cong'],
  };

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should use deterministic stratified Top 3 with distinct roles and premium.price >= safe.price when GEMINI_API_KEY is missing', async () => {
    const configMock = {
      get: jest.fn().mockReturnValue(''),
    } as unknown as ConfigService;

    const service = new GigiRerankerService(configMock);
    const ranked = await service.rerankAndExplain(sampleCandidates, context);

    expect(ranked).toHaveLength(3);
    const unique = ranked.find((r) => r.psychologicalRole === 'unique');
    const safe = ranked.find((r) => r.psychologicalRole === 'safe');
    const premium = ranked.find((r) => r.psychologicalRole === 'premium');

    expect(unique?.productId).toBe(101);
    expect(safe).toBeDefined();
    expect(premium).toBeDefined();
    expect(premium!.price).toBeGreaterThanOrEqual(safe!.price);
    expect(unique?.rerankSource).toBe('deterministic_stratified');
    expect(unique?.aiReason).toContain('Lan');
  });

  it('should parse valid Gemini Tier 3 JSON picks and apply personalized aiReason', async () => {
    const configMock = {
      get: jest.fn((key: string) => {
        if (key === 'app.geminiApiKey') return 'test-key';
        if (key === 'app.geminiModel') return 'gemini-test';
        if (key === 'app.groqApiKey') return '';
        return '';
      }),
    } as unknown as ConfigService;

    jest.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      picks: [
                        {
                          role: 'unique',
                          productId: 101,
                          aiReason:
                            'Hương oải hương dịu nhẹ giúp Lan thư giãn sau giờ làm.',
                        },
                        {
                          role: 'safe',
                          productId: 102,
                          aiReason:
                            'Bình giữ nhiệt dùng mỗi ngày, rất thực tế và bền bỉ.',
                        },
                        {
                          role: 'premium',
                          productId: 103,
                          aiReason:
                            'Set khăn lụa và trà hoa hộp sang trọng cho dịp kỷ niệm.',
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
    } as unknown as Response);

    const service = new GigiRerankerService(configMock);
    const ranked = await service.rerankAndExplain(sampleCandidates, context);

    expect(ranked[0].psychologicalRole).toBe('unique');
    expect(ranked[0].rerankSource).toBe('gemini');
    expect(ranked[0].aiReason).toContain('oải hương');
    expect(ranked[1].psychologicalRole).toBe('safe');
    expect(ranked[2].psychologicalRole).toBe('premium');
  });

  it('should reject hallucinated productIds from Gemini and fall back to deterministic stratified picks', async () => {
    const configMock = {
      get: jest.fn((key: string) => {
        if (key === 'app.geminiApiKey') return 'test-key';
        if (key === 'app.geminiModel') return 'gemini-test';
        if (key === 'app.groqApiKey') return '';
        return '';
      }),
    } as unknown as ConfigService;

    jest.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      picks: [
                        {
                          role: 'unique',
                          productId: 999999,
                          aiReason: 'Fake item',
                        },
                        { role: 'safe', productId: 102, aiReason: 'Ok' },
                        { role: 'premium', productId: 103, aiReason: 'Ok' },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
    } as unknown as Response);

    const service = new GigiRerankerService(configMock);
    const ranked = await service.rerankAndExplain(sampleCandidates, context);

    expect(ranked.map((r) => r.productId)).not.toContain(999999);
    expect(ranked[0].rerankSource).toBe('deterministic_stratified');
  });

  it('should fallback to Groq when Gemini returns 503 and mark rerankSource as groq', async () => {
    const configMock = {
      get: jest.fn((key: string) => {
        if (key === 'app.geminiApiKey') return 'test-key';
        if (key === 'app.geminiModel') return 'gemini-flash-lite-latest';
        if (key === 'app.groqApiKey') return 'fake-groq-key';
        if (key === 'app.groqModel') return 'qwen/qwen3.8-27b';
        if (key === 'app.aiPrimaryProvider') return 'gemini';
        return '';
      }),
    } as unknown as ConfigService;

    jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce({ ok: false, status: 503 } as Response)
      .mockResolvedValueOnce({ ok: false, status: 503 } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    picks: [
                      {
                        role: 'unique',
                        productId: 101,
                        aiReason: 'Nến thơm thư giãn đúng gu của Lan.',
                      },
                      {
                        role: 'safe',
                        productId: 102,
                        aiReason: 'Bình giữ nhiệt dùng hằng ngày cực tiện.',
                      },
                      {
                        role: 'premium',
                        productId: 103,
                        aiReason: 'Set khăn lụa & trà hoa cao cấp sang trọng.',
                      },
                    ],
                  }),
                },
              },
            ],
          }),
      } as Response);

    const service = new GigiRerankerService(configMock);
    const ranked = await service.rerankAndExplain(sampleCandidates, context);

    expect(ranked[0].psychologicalRole).toBe('unique');
    expect(ranked[0].rerankSource).toBe('groq');
    expect(ranked[0].aiReason).toContain('Lan');
  });

  it('should prefer Groq first by default when both Groq and Gemini keys exist', async () => {
    const configMock = {
      get: jest.fn((key: string) => {
        if (key === 'app.geminiApiKey') return 'test-key';
        if (key === 'app.geminiModel') return 'gemini-flash-lite-latest';
        if (key === 'app.groqApiKey') return 'fake-groq-key';
        if (key === 'app.groqModel') return 'qwen/qwen3.8-27b';
        return undefined;
      }),
    } as unknown as ConfigService;

    const fetchSpy = jest.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: () =>
        Promise.resolve({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  picks: [
                    {
                      role: 'unique',
                      productId: 101,
                      aiReason: 'Nến thơm dịu nhẹ cho buổi hẹn đầu.',
                    },
                    {
                      role: 'safe',
                      productId: 102,
                      aiReason: 'Bình giữ nhiệt tiện dụng hằng ngày.',
                    },
                    {
                      role: 'premium',
                      productId: 103,
                      aiReason: 'Set khăn lụa chỉn chu và tinh tế.',
                    },
                  ],
                }),
              },
            },
          ],
        }),
    } as Response);

    const service = new GigiRerankerService(configMock);
    const ranked = await service.rerankAndExplain(sampleCandidates, context);

    expect(ranked[0].rerankSource).toBe('groq');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect((fetchSpy.mock.calls[0] as [string])[0]).toBe(
      'https://api.groq.com/openai/v1/chat/completions',
    );
  });

  it('should rotate to the second Groq key when the first key returns 429', async () => {
    const configMock = {
      get: jest.fn((key: string) => {
        if (key === 'app.geminiApiKey') return '';
        if (key === 'app.groqApiKey') return 'fake-groq-1,fake-groq-2';
        if (key === 'app.groqModel') return 'qwen/qwen3.8-27b';
        return undefined;
      }),
    } as unknown as ConfigService;

    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce({ ok: false, status: 429 } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    picks: [
                      {
                        role: 'unique',
                        productId: 101,
                        aiReason: 'Nến thơm dịu nhẹ.',
                      },
                      {
                        role: 'safe',
                        productId: 102,
                        aiReason: 'Bình giữ nhiệt tiện lợi.',
                      },
                      {
                        role: 'premium',
                        productId: 103,
                        aiReason: 'Set khăn lụa tinh tế.',
                      },
                    ],
                  }),
                },
              },
            ],
          }),
      } as Response);

    const service = new GigiRerankerService(configMock);
    const ranked = await service.rerankAndExplain(sampleCandidates, context);

    expect(ranked[0].rerankSource).toBe('groq');
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const auth1 = (
      (fetchSpy.mock.calls[0] as [string, RequestInit])[1].headers as Record<
        string,
        string
      >
    ).Authorization;
    const auth2 = (
      (fetchSpy.mock.calls[1] as [string, RequestInit])[1].headers as Record<
        string,
        string
      >
    ).Authorization;
    expect(auth1).toBe('Bearer fake-groq-1');
    expect(auth2).toBe('Bearer fake-groq-2');
  });

  it('should skip LLM calls and cap results when enableLlm is false and maxResults is 5', async () => {
    const configMock = {
      get: jest.fn((key: string) => {
        if (key === 'app.groqApiKey') return 'fake-groq-key';
        if (key === 'app.geminiApiKey') return 'fake-gemini-key';
        if (key === 'app.aiPrimaryProvider') return 'groq';
        return undefined;
      }),
    } as unknown as ConfigService;

    const fetchSpy = jest.spyOn(global, 'fetch');
    const extendedCandidates = Array.from({ length: 8 }, (_, idx) => ({
      ...sampleCandidates[0],
      productId: 200 + idx,
      productName: `Sản phẩm thử ${idx + 1}`,
      price: 200000 + idx * 50000,
      primaryCategory: `cat-${idx}`,
      rankOrder: idx + 1,
    }));

    const service = new GigiRerankerService(configMock);
    const ranked = await service.rerankAndExplain(extendedCandidates, context, {
      enableLlm: false,
      maxResults: 5,
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(ranked[0].rerankSource).toBe('deterministic_stratified');
    expect(ranked.length).toBeLessThanOrEqual(5);
  });
});
