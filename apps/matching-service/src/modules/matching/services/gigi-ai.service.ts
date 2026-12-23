import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  GigiAiParsedResult,
  GigiConversationContext,
  GigiConversationStep,
  GigiCurrentCriteriaContext,
  GigiExtractedCriteria,
} from '../dto/parse-ai-intent.dto';
import {
  buildQuickRepliesForStep,
  getOccasionLabel,
  getRelationshipLabel,
} from '../utils/matching-presentation.util';
import { inferOccasionSlugFromText } from '../utils/matching-taxonomy.util';
import {
  REFUSAL_DEFAULT_MESSAGE,
  SYSTEM_GUARDRAIL_PROMPT,
} from './gigi-ai/gigi-ai.constants';
import { extractQualitativeBudget } from './gigi-ai/gigi-budget-parser.util';
import {
  buildConsultativeReply,
  needsGenderStep,
  normalizeCriteria,
  resolveNextStep,
} from './gigi-ai/gigi-criteria-normalizer.util';
import { parseRuleBasedFallback } from './gigi-ai/gigi-rule-fallback.util';
import { getRotatedKeys, parseApiKeyList } from './gigi-ai/ai-key-pool.util';

export { parseBudget } from './gigi-ai/gigi-budget-parser.util';

interface CachedIntent {
  result: GigiAiParsedResult;
  expireAt: number;
}

@Injectable()
export class GigiAiService {
  private readonly logger = new Logger(GigiAiService.name);
  private readonly geminiApiKeys: string[];
  private readonly model: string;
  private readonly groqApiKeys: string[];
  private readonly groqModel: string;
  private readonly primaryProvider: 'groq' | 'gemini';
  private geminiKeyCursor = 0;
  private groqKeyCursor = 0;
  private readonly intentCache = new Map<string, CachedIntent>();
  private readonly CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 giờ
  private readonly MAX_CACHE_SIZE = 5000;

  constructor(private readonly configService: ConfigService) {
    const fromConfig = this.configService.get<string>('app.geminiApiKey', {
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
      this.configService.get<string>('app.geminiModel', { infer: true }) ??
      process.env.GEMINI_MODEL ??
      'gemini-flash-lite-latest';

    const groqFromConfig = this.configService.get<string>('app.groqApiKey', {
      infer: true,
    });
    this.groqApiKeys =
      groqFromConfig !== undefined
        ? parseApiKeyList(groqFromConfig)
        : parseApiKeyList(process.env.GROQ_API_KEY, process.env.GROQ_API_KEYS);
    this.groqModel =
      this.configService.get<string>('app.groqModel', { infer: true }) ??
      process.env.GROQ_MODEL ??
      'qwen/qwen3.8-27b';
    const configuredProvider =
      this.configService.get<string>('app.aiPrimaryProvider', {
        infer: true,
      }) ?? process.env.AI_PRIMARY_PROVIDER;
    this.primaryProvider =
      configuredProvider?.toLowerCase() === 'gemini' ? 'gemini' : 'groq';

    if (this.geminiApiKeys.length > 0) {
      this.logger.log(
        `GigiAiService initialized with Gemini API (model: ${this.model}, keys: ${this.geminiApiKeys.length})`,
      );
    } else {
      this.logger.warn(
        'GEMINI_API_KEY not set. GigiAiService will skip Gemini.',
      );
    }

    if (this.groqApiKeys.length > 0) {
      this.logger.log(
        `GigiAiService Groq enabled (model: ${this.groqModel}, keys: ${this.groqApiKeys.length})`,
      );
    }
  }

  /**
   * Phân tích câu nói tự do của người dùng bằng LLM (có Guardrails) hoặc Fallback Regex
   * Tích hợp Intent Cache (In-memory TTL 24h) để phản hồi tức thì và tiết kiệm chi phí
   */
  async parseUserIntent(
    message: string,
    context?: GigiConversationContext,
  ): Promise<GigiAiParsedResult> {
    const trimmed = (message ?? '').normalize('NFC').trim();
    if (!trimmed) {
      return {
        isGiftRelated: true,
        extractedCriteria: {},
        source: 'rule_based_fallback',
      };
    }

    const hasContext = Boolean(
      context?.history?.length ||
      context?.currentCriteria ||
      context?.currentStep,
    );

    // Tầng 0: Kiểm tra Intent Cache (TTL 24h) cho truy vấn đơn lượt
    const cacheKey = trimmed.toLowerCase().replace(/\s+/g, ' ');
    if (!hasContext) {
      const cached = this.intentCache.get(cacheKey);
      if (cached && cached.expireAt > Date.now()) {
        this.logger.log(
          `[Intent Cache HIT] Instant response for: "${trimmed}"`,
        );
        return {
          ...cached.result,
          source: 'cache',
        };
      }
    }

    let result: GigiAiParsedResult | null = null;
    const deadlineAt = Date.now() + 6500;
    const providers: Array<'groq' | 'gemini'> =
      this.primaryProvider === 'gemini'
        ? ['gemini', 'groq']
        : ['groq', 'gemini'];

    for (let idx = 0; idx < providers.length; idx++) {
      if (result) break;
      const provider = providers[idx];
      if (idx > 0 && deadlineAt - Date.now() < 1000) {
        break;
      }

      if (provider === 'groq' && this.groqApiKeys.length > 0) {
        try {
          result = await this.callGroqWithGuardrails(
            trimmed,
            context,
            deadlineAt,
          );
        } catch (err: unknown) {
          const errorMsg = err instanceof Error ? err.message : String(err);
          this.logger.warn(
            `Groq API call failed (${errorMsg}), trying fallback providers.`,
          );
        }
      } else if (provider === 'gemini' && this.geminiApiKeys.length > 0) {
        try {
          result = await this.callGeminiWithGuardrails(
            trimmed,
            context,
            deadlineAt,
          );
        } catch (err: unknown) {
          const errorMsg = err instanceof Error ? err.message : String(err);
          this.logger.warn(
            `Gemini API call failed (${errorMsg}), trying fallback providers.`,
          );
        }
      }
    }

    // 2. Chế độ Fallback: Quy tắc thông minh + Regex Guardrails (Zero Crash)
    if (!result) {
      result = parseRuleBasedFallback(trimmed, context);
    }

    // 3. Lưu vào Cache với TTL 24h nếu là truy vấn đơn lượt hợp lệ (không cache kết quả fallback do LLM lỗi tạm thời)
    if (
      !hasContext &&
      result &&
      result.isGiftRelated &&
      (result.source === 'gemini' ||
        result.source === 'groq' ||
        (this.geminiApiKeys.length === 0 && this.groqApiKeys.length === 0))
    ) {
      if (this.intentCache.size >= this.MAX_CACHE_SIZE) {
        const oldestKey = this.intentCache.keys().next().value;
        if (oldestKey) this.intentCache.delete(oldestKey);
      }
      this.intentCache.set(cacheKey, {
        result,
        expireAt: Date.now() + this.CACHE_TTL_MS,
      });
    }

    return result;
  }

  private formatCriteriaContextBlock(
    context?: GigiConversationContext,
  ): string {
    const cur: GigiCurrentCriteriaContext | undefined =
      context?.currentCriteria;
    const parts: string[] = [];
    if (context?.currentStep) {
      parts.push(`Bước hiện tại: ${context.currentStep}`);
    }
    if (cur) {
      if (cur.recipientName || cur.relationship) {
        parts.push(
          `Người nhận: ${cur.recipientName || 'Chưa rõ'} (quan hệ: ${cur.relationship || 'chưa rõ'})`,
        );
      }
      if (cur.gender && cur.gender !== 'unknown') {
        parts.push(
          `Giới tính: ${cur.gender.toLowerCase() === 'male' ? 'Nam' : 'Nữ'}`,
        );
      }
      parts.push(`Dịp tặng: ${cur.occasion || 'Chưa chọn'}`);
      parts.push(
        cur.budgetMax && cur.budgetMax > 0
          ? `Ngân sách: ${(cur.budgetMin ?? 0).toLocaleString('vi-VN')}đ - ${cur.budgetMax.toLocaleString('vi-VN')}đ`
          : 'Ngân sách: Chưa chọn',
      );
      if (cur.interests?.length) {
        parts.push(`Sở thích đã biết: ${cur.interests.join(', ')}`);
      }
      if (cur.avoidNotes) {
        parts.push(`Điều cần tránh: ${cur.avoidNotes}`);
      }
      if (cur.meanings?.length) {
        parts.push(`Thông điệp: ${cur.meanings.join(', ')}`);
      }
    }
    return parts.join('\n');
  }

  private buildGeminiContents(
    message: string,
    context?: GigiConversationContext,
  ): Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> {
    const historyTurns = (context?.history ?? [])
      .slice(-8)
      .filter((item) => Boolean(item?.text?.trim()))
      .map((item) => ({
        role: (item.sender === 'gigi' ? 'model' : 'user') as 'user' | 'model',
        parts: [{ text: item.text.trim().slice(0, 500) }],
      }));

    const contextBlock = this.formatCriteriaContextBlock(context);
    const userPrompt = contextBlock
      ? `[NGỮ CẢNH HỒ SƠ HIỆN TẠI]\n${contextBlock}\n\n[TIN NHẮN MỚI CỦA KHÁCH]\n${message}`
      : `Phân tích câu nhập sau của người dùng: "${message}"`;

    return [
      ...historyTurns,
      {
        role: 'user',
        parts: [{ text: userPrompt }],
      },
    ];
  }

  /**
   * Gọi Gemini REST API với cấu hình JSON Output và System Guardrails (tự thử model dự phòng khi quá tải)
   */
  private async callGeminiWithGuardrails(
    message: string,
    context?: GigiConversationContext,
    deadlineAt = Date.now() + 8600,
  ): Promise<GigiAiParsedResult | null> {
    const hasContext = Boolean(
      context?.history?.length ||
      context?.currentCriteria ||
      context?.currentStep,
    );

    const requestPayload = {
      contents: this.buildGeminiContents(message, context),
      systemInstruction: {
        parts: [{ text: SYSTEM_GUARDRAIL_PROMPT }],
      },
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: hasContext ? 0.45 : 0.1,
      },
    };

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
            body: JSON.stringify(requestPayload),
            signal: controller.signal,
          });

          if (!res.ok) {
            const errorText = await res.text();
            this.logger.warn(
              `Gemini API (${modelName}, key #${keyIndex + 1}/${this.geminiApiKeys.length}) returned status ${res.status}: ${errorText}`,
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
          if (!rawJson) {
            continue;
          }

          this.geminiKeyCursor = (keyIndex + 1) % this.geminiApiKeys.length;
          return this.processLlmJsonPayload(
            rawJson,
            message,
            context,
            'gemini',
          );
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          this.logger.warn(
            `Gemini API (${modelName}, key #${keyIndex + 1}/${this.geminiApiKeys.length}) error: ${msg}`,
          );
          this.geminiKeyCursor = (keyIndex + 1) % this.geminiApiKeys.length;
        } finally {
          clearTimeout(timeout);
        }
      }
    }

    return null;
  }

  /**
   * Gọi Groq API (OpenAI-compatible JSON mode) làm tầng AI dự phòng khi Gemini không khả dụng
   */
  private async callGroqWithGuardrails(
    message: string,
    context?: GigiConversationContext,
    deadlineAt = Date.now() + 8600,
  ): Promise<GigiAiParsedResult | null> {
    const hasContext = Boolean(
      context?.history?.length ||
      context?.currentCriteria ||
      context?.currentStep,
    );

    const historyMessages = (context?.history ?? [])
      .slice(-8)
      .filter((item) => Boolean(item?.text?.trim()))
      .map((item) => ({
        role: (item.sender === 'gigi' ? 'assistant' : 'user') as
          | 'user'
          | 'assistant',
        content: item.text.trim().slice(0, 500),
      }));

    const contextBlock = this.formatCriteriaContextBlock(context);
    const userPrompt = contextBlock
      ? `[NGỮ CẢNH HỒ SƠ HIỆN TẠI]\n${contextBlock}\n\n[TIN NHẮN MỚI CỦA KHÁCH]\n${message}`
      : `Phân tích câu nhập sau của người dùng: "${message}"`;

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
        temperature: hasContext ? 0.3 : 0.1,
        max_tokens: 800,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM_GUARDRAIL_PROMPT },
          ...historyMessages,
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
            const errorText = await res.text();
            this.logger.warn(
              `Groq API (${groqModelName}, key #${keyIndex + 1}/${this.groqApiKeys.length}) returned status ${res.status}: ${errorText}`,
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
          if (!rawJson) {
            continue;
          }

          this.groqKeyCursor = (keyIndex + 1) % this.groqApiKeys.length;
          return this.processLlmJsonPayload(rawJson, message, context, 'groq');
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          this.logger.warn(
            `Groq API (${groqModelName}, key #${keyIndex + 1}/${this.groqApiKeys.length}) error: ${msg}`,
          );
          this.groqKeyCursor = (keyIndex + 1) % this.groqApiKeys.length;
        } finally {
          clearTimeout(timeout);
        }
      }
    }

    return null;
  }

  private processLlmJsonPayload(
    rawJson: string,
    message: string,
    context: GigiConversationContext | undefined,
    source: 'gemini' | 'groq',
  ): GigiAiParsedResult {
    const hasContext = Boolean(
      context?.history?.length ||
      context?.currentCriteria ||
      context?.currentStep,
    );

    type LlmParsedPayload = {
      isGiftRelated?: boolean;
      refusalMessage?: string;
      replyMessage?: string;
      nextStep?: GigiConversationStep;
      readyToRecommend?: boolean;
      extractedCriteria?: GigiExtractedCriteria;
    };

    let parsed = JSON.parse(rawJson) as LlmParsedPayload | LlmParsedPayload[];

    if (Array.isArray(parsed)) {
      parsed = parsed[0] ?? {};
    }

    if (parsed.isGiftRelated === false) {
      return {
        isGiftRelated: false,
        refusalMessage: parsed.refusalMessage ?? REFUSAL_DEFAULT_MESSAGE,
        extractedCriteria: {},
        source,
      };
    }

    const extracted = parsed.extractedCriteria ?? {};
    normalizeCriteria(extracted, hasContext);

    if (extracted.occasion && !extracted.occasionSlug) {
      extracted.occasionSlug =
        inferOccasionSlugFromText(extracted.occasion) ?? 'tang-bat-ngo';
    }

    const qualBudget =
      extracted.budgetMax == null
        ? extractQualitativeBudget(message, context?.currentStep)
        : null;
    if (qualBudget) {
      extracted.budgetMin = qualBudget.budgetMin;
      extracted.budgetMax = qualBudget.budgetMax;
    }

    const validSteps: GigiConversationStep[] = [
      'recipient',
      'gender',
      'occasion',
      'budget',
      'interests',
      'results',
    ];
    let nextStep =
      parsed.nextStep && validSteps.includes(parsed.nextStep)
        ? parsed.nextStep
        : resolveNextStep(
            extracted,
            context?.currentCriteria,
            context?.currentStep,
          );

    if (
      nextStep === 'occasion' &&
      (extracted.occasion || context?.currentCriteria?.occasion)
    ) {
      nextStep = resolveNextStep(
        extracted,
        context?.currentCriteria,
        context?.currentStep,
      );
    }

    const mergedRel =
      extracted.relationship || context?.currentCriteria?.relationship;
    const mergedBudgetMax =
      extracted.budgetMax ?? context?.currentCriteria?.budgetMax ?? 0;
    const removedInterestSet = new Set(
      (extracted.removeInterests ?? []).map((item) => item.toLowerCase()),
    );
    const remainingContextInterests = (
      context?.currentCriteria?.interests ?? []
    ).filter((item) => !removedInterestSet.has(item.toLowerCase()));
    const hasInterests = Boolean(
      (extracted.interests && extracted.interests.length > 0) ||
      (extracted.interestSlugs && extracted.interestSlugs.length > 0) ||
      remainingContextInterests.length > 0,
    );
    const explicitSkipOrInstant =
      /gợi ý ngay|gợi ý luôn|xem gợi ý|xem luôn|xem ngay|tìm luôn|chọn giúp|đề xuất luôn|bỏ qua|không rõ|không có|gì cũng được|sao cũng được/iu.test(
        message,
      );
    const isAnsweringInterests = context?.currentStep === 'interests';
    const waitingForGender =
      !explicitSkipOrInstant &&
      needsGenderStep(
        extracted,
        context?.currentCriteria,
        context?.currentStep,
      );
    const canRecommend = Boolean(
      !waitingForGender &&
      mergedRel &&
      mergedBudgetMax >= 50_000 &&
      (hasInterests || isAnsweringInterests || explicitSkipOrInstant),
    );
    const shouldAutoRecommend =
      canRecommend &&
      (Boolean(parsed.readyToRecommend) ||
        Boolean(qualBudget) ||
        (context?.currentStep === 'budget' && Boolean(extracted.budgetMax)) ||
        (isAnsweringInterests && hasInterests) ||
        explicitSkipOrInstant);

    if (shouldAutoRecommend) {
      nextStep = 'results';
    } else if (waitingForGender) {
      nextStep = 'gender';
    } else if (mergedRel && mergedBudgetMax >= 50_000 && !hasInterests) {
      nextStep = resolveNextStep(
        extracted,
        context?.currentCriteria,
        context?.currentStep,
      );
    }

    const rawReply = parsed.replyMessage?.trim() || extracted.greetingAdvice;
    const replyMessage =
      !shouldAutoRecommend &&
      nextStep === 'gender' &&
      (!rawReply || !/nam|nữ|giới tính/iu.test(rawReply))
        ? buildConsultativeReply(message, extracted, context, 'gender', false)
        : !shouldAutoRecommend &&
            nextStep === 'interests' &&
            (!rawReply || !/sở thích|thích|tránh|lưu ý|dị ứng/iu.test(rawReply))
          ? buildConsultativeReply(
              message,
              extracted,
              context,
              'interests',
              false,
            )
          : rawReply;

    if (extracted.relationship) {
      extracted.relationshipLabel = getRelationshipLabel(
        extracted.relationship,
      );
    }
    if (extracted.occasion || extracted.occasionSlug) {
      extracted.occasionLabel =
        extracted.occasion || getOccasionLabel(extracted.occasionSlug);
    }

    const uxMeta = buildQuickRepliesForStep(nextStep, shouldAutoRecommend);

    return {
      isGiftRelated: true,
      replyMessage,
      nextStep,
      readyToRecommend: shouldAutoRecommend,
      ...uxMeta,
      extractedCriteria: extracted,
      source,
    };
  }
}
