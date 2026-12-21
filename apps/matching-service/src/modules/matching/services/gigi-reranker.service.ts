import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ScoredRecommendation } from './matching-engine.service';
import { getRotatedKeys, parseApiKeyList } from './gigi-ai/ai-key-pool.util';

export type PsychologicalRole = 'safe' | 'unique' | 'premium';

export interface RerankContext {
  recipientName?: string;
  relationship: string;
  occasionSlug?: string;
  budgetMin: number;
  budgetMax: number;
  ageGroup?: string;
  gender?: string;
  interests?: string[];
  avoidNotes?: string;
  notes?: string;
  conversationSummary?: string;
  closeness?: string;
  giftStyle?: string;
}

export interface RerankOptions {
  enableLlm?: boolean;
  maxResults?: number;
}

interface GeminiRerankPick {
  role: PsychologicalRole;
  productId: number;
  aiReason: string;
}

interface GeminiRerankResponse {
  picks?: GeminiRerankPick[];
}

const RERANK_SYSTEM_PROMPT = `Bạn là GiGi - Giám đốc nghệ thuật & chuyên gia tâm lý chọn quà của GiftMatch Việt Nam.
Nhiệm vụ (Tầng 3 - AI Re-ranker): Từ danh sách 10-15 sản phẩm THẬT đã qua lọc (TUYỆT ĐỐI KHÔNG tự bịa sản phẩm hay productId ngoài danh sách), hãy chọn đúng 3 sản phẩm khác nhau đóng 3 vai trò tâm lý cho người mua:
1. "unique" (Phương án Độc đáo / GiGi khuyên chọn): Hợp gu, giàu dấu ấn cá nhân nhất với hồ sơ và bối cảnh hội thoại.
2. "safe" (Phương án An toàn): Thiết thực, dễ đón nhận, điểm đánh giá tốt và mức giá vừa vặn, ít rủi ro.
3. "premium" (Phương án Cao cấp): Đẳng cấp, chỉn chu, hoàn thiện sang trọng hơn — giá nên ở phân khúc cao hơn hoặc bằng phương án "safe" trong danh sách nếu có thể.

RÀNG BUỘC BẮT BUỘC:
- Cố gắng chọn 3 sản phẩm thuộc các danh mục (primaryCategory) khác nhau nếu danh sách đủ đa dạng.
- Không chọn trùng productId giữa 3 vai trò (khi danh sách >= 3 sản phẩm).
- Viết "aiReason" bằng tiếng Việt tự nhiên (1-2 câu, 80-220 ký tự), giải thích cụ thể vì sao món này hợp với đúng người nhận, dịp tặng, sở thích/độ tuổi hoặc ghi chú của khách. Không nói sáo rỗng.

CHỈ TRẢ VỀ JSON THUẦN TÚY THEO ĐỊNH DẠNG:
{
  "picks": [
    { "role": "unique", "productId": 123, "aiReason": "..." },
    { "role": "safe", "productId": 456, "aiReason": "..." },
    { "role": "premium", "productId": 789, "aiReason": "..." }
  ]
}`;

function truncateMeaning(text: string, maxLen = 290): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 3).trim()}...`;
}

@Injectable()
export class GigiRerankerService {
  private readonly logger = new Logger(GigiRerankerService.name);
  private readonly geminiApiKeys: string[];
  private readonly model: string;
  private readonly groqApiKeys: string[];
  private readonly groqModel: string;
  private readonly primaryProvider: 'groq' | 'gemini';
  private geminiKeyCursor = 0;
  private groqKeyCursor = 0;

  constructor(@Optional() private readonly configService?: ConfigService) {
    const fromConfig = this.configService?.get<string>('app.geminiApiKey', {
      infer: true,
    });
    this.geminiApiKeys =
      fromConfig !== undefined
        ? parseApiKeyList(fromConfig)
        : parseApiKeyList(
            process.env.GEMINI_API_KEY,
            process.env.GEMINI_API_KEYS,
          );
    this.model =
      this.configService?.get<string>('app.geminiModel', { infer: true }) ??
      process.env.GEMINI_MODEL ??
      'gemini-flash-lite-latest';

    const groqFromConfig = this.configService?.get<string>('app.groqApiKey', {
      infer: true,
    });
    this.groqApiKeys =
      groqFromConfig !== undefined
        ? parseApiKeyList(groqFromConfig)
        : parseApiKeyList(process.env.GROQ_API_KEY, process.env.GROQ_API_KEYS);
    this.groqModel =
      this.configService?.get<string>('app.groqModel', { infer: true }) ??
      process.env.GROQ_MODEL ??
      'qwen/qwen3.8-27b';
    const configuredProvider =
      this.configService?.get<string>('app.aiPrimaryProvider', {
        infer: true,
      }) ?? process.env.AI_PRIMARY_PROVIDER;
    this.primaryProvider =
      configuredProvider?.toLowerCase() === 'gemini' ? 'gemini' : 'groq';
  }

  /**
   * Tầng 3 Hybrid AI: Chọn Top 3 phân tầng tâm lý (Độc đáo / An toàn / Cao cấp) từ danh sách ứng viên thật
   * và sinh lý do gợi ý cá nhân hóa (Gemini → Groq fallback → deterministic stratified fallback).
   */
  async rerankAndExplain(
    candidates: ScoredRecommendation[],
    context: RerankContext,
    options?: RerankOptions,
  ): Promise<ScoredRecommendation[]> {
    if (candidates.length === 0) {
      return [];
    }

    const enableLlm = options?.enableLlm ?? true;
    const maxResults = options?.maxResults ?? 10;
    const shortlist = candidates.slice(0, 12);
    const deadlineAt = Date.now() + 5500;
    const providers: Array<'groq' | 'gemini'> =
      this.primaryProvider === 'gemini'
        ? ['gemini', 'groq']
        : ['groq', 'gemini'];

    if (enableLlm) {
      for (let idx = 0; idx < providers.length; idx++) {
        const provider = providers[idx];
        if (idx > 0 && deadlineAt - Date.now() < 1000) {
          break;
        }

        if (provider === 'groq' && this.groqApiKeys.length > 0) {
          try {
            const groqPicks = await this.callGroqReranker(
              shortlist,
              context,
              deadlineAt,
            );
            if (groqPicks) {
              return this.assembleRankedList(
                candidates,
                groqPicks,
                'groq',
                maxResults,
              );
            }
          } catch (err) {
            this.logger.warn(
              `[Tier 3 Re-ranker] Groq unavailable or timed out: ${
                err instanceof Error ? err.message : String(err)
              }`,
            );
          }
        } else if (provider === 'gemini' && this.geminiApiKeys.length > 0) {
          try {
            const aiPicks = await this.callGeminiReranker(
              shortlist,
              context,
              deadlineAt,
            );
            if (aiPicks) {
              return this.assembleRankedList(
                candidates,
                aiPicks,
                'gemini',
                maxResults,
              );
            }
          } catch (err) {
            this.logger.warn(
              `[Tier 3 Re-ranker] Gemini unavailable or timed out: ${
                err instanceof Error ? err.message : String(err)
              }`,
            );
          }
        }
      }
    }

    const fallbackPicks = this.buildDeterministicStratifiedTop3(
      shortlist,
      context,
    );
    return this.assembleRankedList(
      candidates,
      fallbackPicks,
      'deterministic_stratified',
      maxResults,
    );
  }

  private buildRerankUserPrompt(
    shortlist: ScoredRecommendation[],
    context: RerankContext,
  ): string {
    const compactCandidates = shortlist.map((c) => ({
      productId: c.productId,
      name: c.productName,
      price: c.price,
      rating: c.rating ?? 4.8,
      reviewCount: c.reviewCount ?? 0,
      primaryCategory: c.primaryCategory ?? 'general',
      matchScore: c.matchScore,
      matchReasons: c.matchReasons,
    }));

    return JSON.stringify({
      context: {
        recipientName: context.recipientName ?? 'Người nhận',
        relationship: context.relationship,
        occasion: context.occasionSlug ?? 'đặc biệt',
        budgetRangeVnd: [context.budgetMin, context.budgetMax],
        ageGroup: context.ageGroup ?? 'unknown',
        gender: context.gender ?? 'unknown',
        interests: context.interests ?? [],
        avoidNotes: context.avoidNotes ?? '',
        notes: context.notes ?? '',
        conversationSummary: context.conversationSummary ?? '',
        closeness: context.closeness ?? '',
        giftStyle: context.giftStyle ?? '',
      },
      candidates: compactCandidates,
    });
  }

  private async callGeminiReranker(
    shortlist: ScoredRecommendation[],
    context: RerankContext,
    deadlineAt = Date.now() + 8500,
  ): Promise<GeminiRerankPick[] | null> {
    const userPrompt = this.buildRerankUserPrompt(shortlist, context);
    const modelsToTry =
      this.model !== 'gemini-3.1-flash-lite'
        ? [this.model, 'gemini-3.1-flash-lite']
        : [this.model];

    for (let idx = 0; idx < modelsToTry.length; idx++) {
      const remainingModelMs = deadlineAt - Date.now();
      if (idx > 0 && remainingModelMs < 1500) {
        break;
      }
      const modelName = modelsToTry[idx];
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelName)}:generateContent`;
      const rotatedKeys = getRotatedKeys(
        this.geminiApiKeys,
        this.geminiKeyCursor,
      );

      for (const { key, index: keyIndex } of rotatedKeys) {
        const remainingMs = deadlineAt - Date.now();
        if (remainingMs < 500) {
          break;
        }
        const controller = new AbortController();
        const timeoutMs = Math.max(
          500,
          Math.min(idx === 0 ? 2800 : 2000, remainingMs),
        );
        const timeout = setTimeout(() => controller.abort(), timeoutMs);

        try {
          const res = await fetch(url, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': key,
            },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
              systemInstruction: {
                parts: [{ text: RERANK_SYSTEM_PROMPT }],
              },
              generationConfig: {
                temperature: 0.35,
                responseMimeType: 'application/json',
              },
            }),
            signal: controller.signal,
          });

          if (!res.ok) {
            this.logger.warn(
              `[Tier 3 Re-ranker] Gemini (${modelName}, key #${keyIndex + 1}/${this.geminiApiKeys.length}) status ${res.status}`,
            );
            if (
              res.status === 429 ||
              res.status === 401 ||
              res.status === 403 ||
              res.status === 503
            ) {
              this.geminiKeyCursor = (keyIndex + 1) % this.geminiApiKeys.length;
              continue;
            }
            if (res.status === 404) {
              break;
            }
            return null;
          }

          const data = (await res.json()) as {
            candidates?: Array<{
              content?: { parts?: Array<{ text?: string }> };
            }>;
          };
          const rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text;
          if (!rawJson) continue;

          const picks = this.parseAndValidateRerankJson(rawJson, shortlist);
          this.geminiKeyCursor = (keyIndex + 1) % this.geminiApiKeys.length;
          if (picks) return picks;
          return null;
        } catch (err) {
          this.logger.warn(
            `[Tier 3 Re-ranker] Gemini (${modelName}, key #${keyIndex + 1}/${this.geminiApiKeys.length}) error: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
          this.geminiKeyCursor = (keyIndex + 1) % this.geminiApiKeys.length;
        } finally {
          clearTimeout(timeout);
        }
      }
    }

    return null;
  }

  private async callGroqReranker(
    shortlist: ScoredRecommendation[],
    context: RerankContext,
    deadlineAt = Date.now() + 8500,
  ): Promise<GeminiRerankPick[] | null> {
    const userPrompt = this.buildRerankUserPrompt(shortlist, context);
    const groqModelsToTry = [
      ...new Set([this.groqModel, 'openai/gpt-oss-120b']),
    ];

    for (let idx = 0; idx < groqModelsToTry.length; idx++) {
      const remainingModelMs = deadlineAt - Date.now();
      if (idx > 0 && remainingModelMs < 2000) {
        break;
      }
      const groqModelName = groqModelsToTry[idx];
      const rotatedKeys = getRotatedKeys(this.groqApiKeys, this.groqKeyCursor);

      const groqPayload: Record<string, unknown> = {
        model: groqModelName,
        temperature: 0.3,
        max_tokens: 800,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: RERANK_SYSTEM_PROMPT },
          { role: 'user', content: userPrompt },
        ],
      };
      if (groqModelName.startsWith('qwen/')) {
        groqPayload.reasoning_effort = 'none';
      } else if (groqModelName.startsWith('openai/gpt-oss')) {
        groqPayload.reasoning_effort = 'low';
      }

      for (const { key, index: keyIndex } of rotatedKeys) {
        const remainingMs = deadlineAt - Date.now();
        if (remainingMs < 800) {
          break;
        }
        const controller = new AbortController();
        const timeoutMs = Math.max(800, Math.min(4500, remainingMs));
        const timeout = setTimeout(() => controller.abort(), timeoutMs);

        try {
          const res = await fetch(
            'https://api.groq.com/openai/v1/chat/completions',
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${key}`,
              },
              body: JSON.stringify(groqPayload),
              signal: controller.signal,
            },
          );

          if (!res.ok) {
            this.logger.warn(
              `[Tier 3 Re-ranker] Groq (${groqModelName}, key #${keyIndex + 1}/${this.groqApiKeys.length}) status ${res.status}`,
            );
            this.groqKeyCursor = (keyIndex + 1) % this.groqApiKeys.length;
            if (
              res.status === 429 ||
              res.status === 401 ||
              res.status === 403 ||
              res.status === 503
            ) {
              continue;
            }
            break;
          }

          const data = (await res.json()) as {
            choices?: Array<{
              message?: { content?: string };
            }>;
          };
          const rawJson = data.choices?.[0]?.message?.content;
          if (!rawJson) continue;

          const parsed = this.parseAndValidateRerankJson(rawJson, shortlist);
          this.groqKeyCursor = (keyIndex + 1) % this.groqApiKeys.length;
          if (parsed) return parsed;
        } catch (err) {
          this.logger.warn(
            `[Tier 3 Re-ranker] Groq (${groqModelName}, key #${keyIndex + 1}/${this.groqApiKeys.length}) error: ${
              err instanceof Error ? err.message : String(err)
            }`,
          );
          this.groqKeyCursor = (keyIndex + 1) % this.groqApiKeys.length;
        } finally {
          clearTimeout(timeout);
        }
      }
    }

    return null;
  }

  private parseAndValidateRerankJson(
    rawJson: string,
    shortlist: ScoredRecommendation[],
  ): GeminiRerankPick[] | null {
    const parsed = JSON.parse(rawJson) as GeminiRerankResponse;
    if (!Array.isArray(parsed.picks) || parsed.picks.length === 0) {
      return null;
    }

    const validIds = new Set(shortlist.map((c) => c.productId));
    const seenIds = new Set<number>();
    const seenRoles = new Set<PsychologicalRole>();
    const normalized: GeminiRerankPick[] = [];

    for (const pick of parsed.picks) {
      if (
        !pick ||
        (pick.role !== 'unique' &&
          pick.role !== 'safe' &&
          pick.role !== 'premium')
      ) {
        continue;
      }
      const pid = Number(pick.productId);
      if (!validIds.has(pid) || seenRoles.has(pick.role)) {
        continue;
      }
      if (shortlist.length >= 3 && seenIds.has(pid)) {
        continue;
      }
      seenIds.add(pid);
      seenRoles.add(pick.role);
      normalized.push({
        role: pick.role,
        productId: pid,
        aiReason:
          typeof pick.aiReason === 'string' && pick.aiReason.trim().length > 0
            ? pick.aiReason.trim()
            : '',
      });
    }

    const requiredCount = Math.min(3, shortlist.length);
    if (normalized.length < requiredCount) {
      return null;
    }

    return normalized;
  }

  /**
   * Thuật toán phân tầng có xác định (Fallback Tầng 3):
   * Đảm bảo 3 vai trò khác sản phẩm, ưu tiên khác danh mục và giá Cao cấp >= An toàn khi kho hàng cho phép.
   */
  buildDeterministicStratifiedTop3(
    shortlist: ScoredRecommendation[],
    context: RerankContext,
  ): GeminiRerankPick[] {
    if (shortlist.length === 0) return [];

    const usedIds = new Set<number>();
    const usedCats = new Set<string>();
    const recipientDisplay = context.recipientName || 'người nhận';

    // 1. Unique (Hero): Sản phẩm điểm cao nhất tổng thể
    const uniquePick = shortlist[0];
    usedIds.add(uniquePick.productId);
    if (uniquePick.primaryCategory) usedCats.add(uniquePick.primaryCategory);

    // 2. Safe: Đánh giá cao, nằm trong ngân sách an toàn & ưu tiên khác danh mục
    const midBudget =
      context.budgetMax > 0
        ? context.budgetMin + (context.budgetMax - context.budgetMin) * 0.55
        : uniquePick.price;
    const remainingForSafe = shortlist.filter((c) => !usedIds.has(c.productId));
    const safePool = remainingForSafe.length > 0 ? remainingForSafe : shortlist;
    const safePick = [...safePool].sort((a, b) => {
      const catBonusA =
        a.primaryCategory && !usedCats.has(a.primaryCategory) ? 1.2 : 0;
      const catBonusB =
        b.primaryCategory && !usedCats.has(b.primaryCategory) ? 1.2 : 0;
      const ratingA = (a.rating ?? 4.7) >= 4.8 ? 0.6 : 0;
      const ratingB = (b.rating ?? 4.7) >= 4.8 ? 0.6 : 0;
      const pricePenaltyA = a.price <= midBudget ? 0.4 : 0;
      const pricePenaltyB = b.price <= midBudget ? 0.4 : 0;
      const scoreA = a.matchScore + catBonusA + ratingA + pricePenaltyA;
      const scoreB = b.matchScore + catBonusB + ratingB + pricePenaltyB;
      return scoreB - scoreA;
    })[0];
    usedIds.add(safePick.productId);
    if (safePick.primaryCategory) usedCats.add(safePick.primaryCategory);

    // 3. Premium: Nằm ở nửa trên ngân sách và giá >= safePick.price nếu có ứng viên phù hợp
    const remainingForPremium = shortlist.filter(
      (c) => !usedIds.has(c.productId),
    );
    const premiumPool =
      remainingForPremium.length > 0 ? remainingForPremium : shortlist;
    const higherPriced = premiumPool.filter((c) => c.price >= safePick.price);
    const effectivePremiumPool =
      higherPriced.length > 0 ? higherPriced : premiumPool;
    const premiumPick = [...effectivePremiumPool].sort((a, b) => {
      const catBonusA =
        a.primaryCategory && !usedCats.has(a.primaryCategory) ? 1.0 : 0;
      const catBonusB =
        b.primaryCategory && !usedCats.has(b.primaryCategory) ? 1.0 : 0;
      const tierRatioA =
        context.budgetMax > 0 ? a.price / context.budgetMax : 0.5;
      const tierRatioB =
        context.budgetMax > 0 ? b.price / context.budgetMax : 0.5;
      const scoreA = a.matchScore * 0.7 + tierRatioA * 2.0 + catBonusA;
      const scoreB = b.matchScore * 0.7 + tierRatioB * 2.0 + catBonusB;
      return scoreB - scoreA;
    })[0];

    const formatReason = (
      item: ScoredRecommendation,
      role: PsychologicalRole,
    ): string => {
      const topReason = item.matchReasons[0];
      const priceStr = `${item.price.toLocaleString('vi-VN')}đ`;
      const ratingStr =
        item.rating && item.rating >= 4.7
          ? ` (${item.rating.toFixed(1)}★)`
          : '';

      if (role === 'unique') {
        return topReason
          ? `${topReason} — điểm nhấn tinh tế cho ${recipientDisplay}${ratingStr}.`
          : `Lựa chọn nổi bật nhất giúp tạo ấn tượng sâu sắc với ${recipientDisplay} (${priceStr}).`;
      }
      if (role === 'safe') {
        return `Thiết thực, dễ dùng hằng ngày${ratingStr} và vừa vặn ngân sách (${priceStr}) để ${recipientDisplay} luôn thoải mái đón nhận.`;
      }
      return `Phiên bản chỉn chu và sang trọng ở tầm giá ${priceStr}${ratingStr}, tôn lên sự trân trọng dành cho ${recipientDisplay}.`;
    };

    const picks: GeminiRerankPick[] = [
      {
        role: 'unique',
        productId: uniquePick.productId,
        aiReason: formatReason(uniquePick, 'unique'),
      },
    ];

    if (shortlist.length >= 2) {
      picks.push({
        role: 'safe',
        productId: safePick.productId,
        aiReason: formatReason(safePick, 'safe'),
      });
    }
    if (shortlist.length >= 3) {
      picks.push({
        role: 'premium',
        productId: premiumPick.productId,
        aiReason: formatReason(premiumPick, 'premium'),
      });
    }

    return picks;
  }

  private assembleRankedList(
    candidates: ScoredRecommendation[],
    picks: GeminiRerankPick[],
    source: 'gemini' | 'groq' | 'deterministic_stratified',
    maxResults = 10,
  ): ScoredRecommendation[] {
    const byId = new Map<number, ScoredRecommendation>();
    for (const c of candidates) {
      byId.set(c.productId, c);
    }

    // Thứ tự ưu tiên: rankOrder 1 = unique (Hero), rankOrder 2 = safe, rankOrder 3 = premium
    const orderedRoles: PsychologicalRole[] = ['unique', 'safe', 'premium'];
    const result: ScoredRecommendation[] = [];
    const includedIds = new Set<number>();

    for (const role of orderedRoles) {
      const pick = picks.find((p) => p.role === role);
      if (!pick) continue;
      const base = byId.get(pick.productId);
      if (!base || includedIds.has(base.productId)) continue;
      includedIds.add(base.productId);
      const reason = pick.aiReason || base.meaningStatement;
      result.push({
        ...base,
        psychologicalRole: role,
        aiReason: reason,
        meaningStatement: truncateMeaning(reason),
        rerankSource: source,
        rankOrder: result.length + 1,
      });
    }

    for (const item of candidates) {
      if (result.length >= maxResults) break;
      if (includedIds.has(item.productId)) continue;
      includedIds.add(item.productId);
      result.push({
        ...item,
        rerankSource: source,
        rankOrder: result.length + 1,
      });
    }

    return result;
  }
}
