import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ResilientHttpService } from '@app/common';
import {
  CATALOG_FALLBACK_REASON,
  GIFT_SUGGESTION_BUDGET_MAX,
  GIFT_SUGGESTION_LIMIT,
  HOLIDAY_CATALOG_FALLBACK_REASON,
  HOLIDAY_GIFT_CACHE_TTL_MS,
  HTTP_POLICY,
} from '../../common/constants/reminder.constants';
import type {
  ReminderEventRecord,
  SuggestedProduct,
} from '../../common/types/reminder.types';
import type { NationalHoliday } from '../../common/utils/national-holidays.util';
import {
  errorMessage,
  extractItems,
  isRecord,
  matchesHolidayTags,
  productScore,
  toSuggestedProduct,
} from '../../common/utils/type-guards.util';
import type { ReminderConfig } from '../../config/reminder-config.type';
import { NotificationPreferenceService } from '../../core/notification-preference.service';
import { internalServiceHeaders } from './internal-headers.util';

/** Kết quả xin gợi ý quà: có `fallbackReason` khi service đích lỗi (vẫn gửi nhắc, không kèm quà) */
export interface GiftSuggestionResult {
  products: SuggestedProduct[];
  fallbackReason: string | null;
}

export interface CatalogFaultSimulation {
  /** Yêu cầu catalog-service giả lập sập (trả 503) — dùng để demo fallback */
  simulateFail?: boolean;
  /** Yêu cầu catalog-service phản hồi chậm N ms — dùng để demo timeout */
  simulateDelayMs?: number;
}

/**
 * Lấy gợi ý quà đính kèm thông báo nhắc.
 * Mọi hàm đều KHÔNG ném lỗi ra ngoài: lỗi hạ tầng → trả danh sách rỗng + fallbackReason
 * (Graceful Degradation — tính năng chính là "nhắc ngày", gợi ý quà chỉ là phần phụ).
 */
@Injectable()
export class GiftSuggestionClient {
  private readonly logger = new Logger(GiftSuggestionClient.name);
  private readonly holidayGiftCache = new Map<
    string,
    { fetchedAt: number; products: SuggestedProduct[] }
  >();

  constructor(
    private readonly resilientHttp: ResilientHttpService,
    private readonly configService: ConfigService<ReminderConfig, true>,
    private readonly preferences: NotificationPreferenceService,
  ) {}

  /**
   * Gợi ý quà cho nhắc sự kiện theo lịch: ưu tiên SVC-3 matching-service (theo ngữ cảnh người nhận),
   * matching lỗi/timeout hoặc không có kết quả → lấy ứng viên chung từ SVC-2 catalog-service.
   */
  async getEventGiftSuggestions(
    event: ReminderEventRecord,
  ): Promise<SuggestedProduct[]> {
    if (
      !this.preferences.wantsGiftSuggestions(event.userId) ||
      event.recipientId <= 0
    ) {
      return [];
    }
    const matched = await this.fetchMatchingSuggestions(event);
    if (matched.length > 0) return matched;

    const { products } = await this.fetchCatalogCandidates();
    return products;
  }

  /** Gợi ý theo ngữ cảnh người nhận từ SVC-3 matching-service; lỗi hạ tầng → danh sách rỗng */
  private async fetchMatchingSuggestions(
    event: ReminderEventRecord,
  ): Promise<SuggestedProduct[]> {
    const app = this.configService.get('app', { infer: true });

    try {
      const response = await this.resilientHttp.request<unknown>({
        serviceName: 'matching-service',
        url: `${app.matchingServiceUrl}/api/v1/matching/sessions`,
        method: 'POST',
        headers: internalServiceHeaders(app.internalServiceToken),
        body: {
          userId: event.userId,
          recipientId: event.recipientId,
          recipientName: event.recipientNameSnapshot,
          relationship: resolveMatchingRelationship(
            event.recipientRelationship,
          ),
          occasionSlug: resolveMatchingOccasion(event),
          budgetMin: 0,
          budgetMax: GIFT_SUGGESTION_BUDGET_MAX,
          useCoinBoost: false,
        },
        ...HTTP_POLICY.matchingSession,
      });

      const responseData = response.data;
      const session =
        isRecord(responseData) && 'data' in responseData
          ? responseData.data
          : responseData;
      if (!isRecord(session) || !Array.isArray(session.recommendations)) {
        this.logger.warn(
          `[GiftSuggestions] Matching service returned no recommendations for event #${event.id}.`,
        );
        return [];
      }

      return (session.recommendations as unknown[])
        .flatMap((recommendation): SuggestedProduct[] => {
          if (!isRecord(recommendation)) return [];
          const id =
            typeof recommendation.productId === 'number'
              ? recommendation.productId
              : recommendation.id;
          const name =
            typeof recommendation.productName === 'string'
              ? recommendation.productName
              : recommendation.name;
          const price =
            typeof recommendation.price === 'number'
              ? recommendation.price
              : Number(recommendation.price);

          if (
            typeof id !== 'number' ||
            !Number.isInteger(id) ||
            id < 1 ||
            typeof name !== 'string' ||
            name.trim().length === 0 ||
            !Number.isFinite(price)
          ) {
            return [];
          }
          return [{ id, name, price }];
        })
        .slice(0, GIFT_SUGGESTION_LIMIT);
    } catch (error: unknown) {
      this.logger.warn(
        `[GiftSuggestions] Matching service unavailable for event #${event.id}, dùng gợi ý từ catalog: ${errorMessage(error)}`,
      );
      return [];
    }
  }

  /**
   * 3 sản phẩm ứng viên từ SVC-2 catalog-service (dùng cho nhắc thủ công / quét cron thủ công).
   * Hỗ trợ tham số giả lập lỗi để demo kịch bản sự cố.
   */
  async fetchCatalogCandidates(
    simulation: CatalogFaultSimulation = {},
  ): Promise<GiftSuggestionResult> {
    const app = this.configService.get('app', { infer: true });
    try {
      const res = await this.resilientHttp.request<unknown>({
        serviceName: 'catalog-service',
        url: `${app.catalogServiceUrl}/api/v1/internal/products/candidates`,
        method: 'POST',
        body: {
          budgetMax: GIFT_SUGGESTION_BUDGET_MAX,
          simulateFail: simulation.simulateFail,
          simulateDelayMs: simulation.simulateDelayMs,
        },
        ...HTTP_POLICY.catalogCandidates,
      });
      const products = extractItems(res.data)
        .map(toSuggestedProduct)
        .filter((p): p is SuggestedProduct => p !== null)
        .slice(0, GIFT_SUGGESTION_LIMIT);
      return { products, fallbackReason: null };
    } catch (error: unknown) {
      this.logger.warn(
        `[GiftSuggestions] Catalog-service lỗi, chuyển sang SENT_WITH_FALLBACK: ${errorMessage(error)}`,
      );
      return { products: [], fallbackReason: CATALOG_FALLBACK_REASON };
    }
  }

  /** 3 gợi ý quà đúng dịp lễ (lọc theo tag của dịp), cache 10 phút vì gửi hàng loạt */
  async fetchHolidayGiftSuggestions(
    holiday: NationalHoliday,
  ): Promise<GiftSuggestionResult> {
    const cached = this.holidayGiftCache.get(holiday.key);
    if (cached && Date.now() - cached.fetchedAt < HOLIDAY_GIFT_CACHE_TTL_MS) {
      return { products: cached.products, fallbackReason: null };
    }
    const app = this.configService.get('app', { infer: true });
    try {
      const res = await this.resilientHttp.request<unknown>({
        serviceName: 'catalog-service',
        url: `${app.catalogServiceUrl}/api/v1/internal/products/candidates`,
        method: 'POST',
        body: { budgetMax: GIFT_SUGGESTION_BUDGET_MAX },
        ...HTTP_POLICY.catalogCandidates,
      });
      const products = extractItems(res.data)
        .filter((item) => matchesHolidayTags(item, holiday.giftTags))
        .sort((a, b) => productScore(b) - productScore(a))
        .map(toSuggestedProduct)
        .filter((p): p is SuggestedProduct => p !== null)
        .slice(0, GIFT_SUGGESTION_LIMIT);
      this.holidayGiftCache.set(holiday.key, {
        fetchedAt: Date.now(),
        products,
      });
      return { products, fallbackReason: null };
    } catch {
      return { products: [], fallbackReason: HOLIDAY_CATALOG_FALLBACK_REASON };
    }
  }
}

/** Quan hệ người nhận (tiếng Việt tự do) → mã quan hệ của matching-service */
export function resolveMatchingRelationship(value?: string | null): string {
  const normalized = (value ?? '')
    .normalize('NFD')
    .replaceAll(/[̀-ͯ]/gu, '')
    .replaceAll(/[đĐ]/gu, 'd')
    .toLowerCase();

  if (normalized.includes('sep')) return 'BOSS';
  if (normalized.includes('dong nghiep')) return 'COLLEAGUE';
  if (normalized.includes('ban be')) return 'FRIEND';
  if (normalized.includes('nguoi yeu')) return 'LOVER';
  if (normalized === 'me') return 'MOTHER';
  if (normalized === 'bo' || normalized === 'cha') return 'FATHER';
  if (normalized.includes('gia dinh')) return 'PARENT';
  if (normalized.includes('doi tac')) return 'PARTNER';
  return 'OTHER';
}

/** Loại sự kiện / tiêu đề → slug dịp tặng quà của matching-service */
export function resolveMatchingOccasion(event: ReminderEventRecord): string {
  if (event.eventType === 'BIRTHDAY') return 'sinh-nhat';
  if (
    event.eventType === 'ANNIVERSARY' ||
    event.eventType === 'WORK_ANNIVERSARY'
  ) {
    return 'ky-niem';
  }

  const title = event.title.toLowerCase();
  if (title.includes('20/10')) return '20-10';
  if (title.includes('20/11')) return '20-11';
  if (title.includes('8/3')) return '8-3';
  if (title.includes('tết')) return 'tet';
  if (title.includes('giáng sinh') || title.includes('noel')) {
    return 'giang-sinh';
  }
  return 'khac';
}
