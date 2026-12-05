import { HttpException, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ResilientHttpService } from '@app/common';
import { MatchingConfig } from '../../../config/matching-config.type';
import {
  ChatRecipientResolution,
  CrmRecipientSummary,
  GigiExtractedCriteria,
  SuggestedRecipientPayload,
} from '../dto/parse-ai-intent.dto';

const RELATIONSHIP_CODE_MAP: Record<string, string> = {
  mother: 'MOTHER',
  father: 'FATHER',
  parent: 'PARENT',
  lover: 'LOVER',
  friend: 'FRIEND',
  colleague: 'COLLEAGUE',
  boss: 'BOSS',
  partner: 'PARTNER',
  child: 'CHILD',
  teacher: 'OTHER',
  other: 'OTHER',
};

const RELATIONSHIP_LABEL_MAP: Record<string, string> = {
  MOTHER: 'Mẹ',
  FATHER: 'Bố',
  PARENT: 'Bố mẹ',
  LOVER: 'Người yêu',
  FRIEND: 'Bạn bè',
  COLLEAGUE: 'Đồng nghiệp',
  BOSS: 'Sếp',
  PARTNER: 'Đối tác',
  CHILD: 'Bé yêu',
  OTHER: 'Người nhận',
};

const GENERIC_RECIPIENT_LABELS = new Set([
  'me',
  'me yeu',
  'me ruot',
  'ma',
  'bo',
  'bo yeu',
  'ba',
  'cha',
  'tia',
  'bo me',
  'cha me',
  'phu huynh',
  'nguoi yeu',
  'ban gai',
  'ban trai',
  'vo',
  'chong',
  'ba xa',
  'ong xa',
  'crush',
  'ban be',
  'ban than',
  'ban',
  'tri ky',
  'dong nghiep',
  'sep',
  'cap tren',
  'doi tac',
  'khach hang',
  'be yeu',
  'be',
  'con',
  'con gai',
  'con trai',
  'chau',
  'em be',
  'nguoi nhan',
  'co giao',
  'thay giao',
  'thay co',
  'giao vien',
  'co chu nhiem',
  'thay chu nhiem',
  'co chu nhiem cap 3',
]);

const ROLE_PREFIXES = [
  'co chu nhiem cap 3',
  'co chu nhiem',
  'thay chu nhiem',
  'co giao',
  'thay giao',
  'giao vien',
  'thay co',
  'nguoi yeu',
  'nguoi nhan',
  'dong nghiep',
  'khach hang',
  'ban than',
  'ban gai',
  'ban trai',
  'ban be',
  'doi tac',
  'bo me',
  'cha me',
  'phu huynh',
  'me yeu',
  'me ruot',
  'bo yeu',
  'be yeu',
  'em be',
  'con gai',
  'con trai',
  'cap tren',
  'ba xa',
  'ong xa',
  'tri ky',
  'me',
  'ma',
  'bo',
  'ba',
  'cha',
  'sep',
  'ban',
  'co',
  'thay',
  'be',
  'chau',
  'con',
  'vo',
  'chong',
];

/** Chuẩn hóa tiếng Việt không dấu, chữ thường để đối chiếu tên/vai trò chính xác */
export function normalizeViText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholePhrase(haystack: string, needle: string): boolean {
  if (!haystack || !needle) {
    return false;
  }
  const pattern = new RegExp(`(^|\\s)${escapeRegExp(needle)}($|\\s)`);
  return pattern.test(haystack);
}

/**
 * Tách phần tên riêng khỏi danh xưng (VD: "bạn thân hùng" -> "hùng", "mẹ lan" -> "lan")
 * Trả về chuỗi rỗng nếu chỉ là danh xưng chung.
 */
export function extractProperNamePart(recipientName?: string): string {
  if (!recipientName) {
    return '';
  }
  const normalized = normalizeViText(recipientName);
  if (!normalized || GENERIC_RECIPIENT_LABELS.has(normalized)) {
    return '';
  }

  for (const prefix of ROLE_PREFIXES) {
    if (normalized === prefix) {
      return '';
    }
    if (normalized.startsWith(`${prefix} `)) {
      const rest = normalized.slice(prefix.length).trim();
      if (rest && !GENERIC_RECIPIENT_LABELS.has(rest)) {
        return rest;
      }
      return '';
    }
  }

  return normalized;
}

function unwrapData<T>(payload: unknown): T {
  if (
    payload &&
    typeof payload === 'object' &&
    'data' in payload &&
    (payload as { data?: unknown }).data !== undefined
  ) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

function mapRelationshipCode(relationship?: string): string {
  if (!relationship) {
    return 'OTHER';
  }
  const key = relationship.trim().toLowerCase();
  return RELATIONSHIP_CODE_MAP[key] ?? relationship.trim().toUpperCase();
}

function mapGenderCode(gender?: string): 'MALE' | 'FEMALE' | 'OTHER' {
  const upper = gender?.trim().toUpperCase();
  if (upper === 'MALE' || upper === 'FEMALE') {
    return upper;
  }
  return 'OTHER';
}

function mapAgeGroup(ageRange?: string | null): string | undefined {
  if (!ageRange) {
    return undefined;
  }
  const numbers = ageRange.match(/\d+/g)?.map((n) => Number(n)) ?? [];
  if (numbers.length === 0) {
    return undefined;
  }
  const avg =
    numbers.length >= 2
      ? Math.round((numbers[0] + numbers[1]) / 2)
      : numbers[0];

  if (avg < 18) return 'UNDER_18';
  if (avg <= 25) return '18_25';
  if (avg <= 35) return '26_35';
  if (avg <= 45) return '36_45';
  if (avg <= 60) return '46_60';
  return 'OVER_60';
}

function extractErrorMessage(error: HttpException): string | undefined {
  const response = error.getResponse();
  if (typeof response === 'string') {
    return response;
  }
  if (response && typeof response === 'object') {
    const obj = response as Record<string, unknown>;
    if (
      obj.error &&
      typeof obj.error === 'object' &&
      'message' in obj.error &&
      typeof (obj.error as { message?: unknown }).message === 'string'
    ) {
      return (obj.error as { message: string }).message;
    }
    if (typeof obj.message === 'string') {
      return obj.message;
    }
  }
  return error.message;
}

export interface ResolveRecipientParams {
  userId?: number;
  criteria: GigiExtractedCriteria;
  autoCreate?: boolean;
  rawMessage?: string;
}

/**
 * Dịch vụ nhận diện & đồng bộ hồ sơ người nhận từ GiGi AI Chat với SVC-1 (User/CRM Service):
 * - Đối chiếu câu chat với danh sách hồ sơ hiện có của user (phân biệt người cũ vs người mới).
 * - Trả về cảnh báo mơ hồ (AMBIGUOUS) khi có nhiều hồ sơ cùng mối quan hệ mà user không nêu tên.
 * - Tự động tạo hồ sơ mới tại SVC-1 khi phát hiện người nhận mới (tôn trọng quota gói FREE/PLUS/PRO).
 */
@Injectable()
export class ChatRecipientResolverService {
  private readonly logger = new Logger(ChatRecipientResolverService.name);

  constructor(
    @Optional() private readonly resilientHttp?: ResilientHttpService,
    @Optional()
    private readonly configService?: ConfigService<MatchingConfig, true>,
  ) {}

  private getUserServiceUrl(): string {
    const appConfig = this.configService?.get('app', { infer: true });
    return (
      appConfig?.userServiceUrl ??
      process.env.USER_SERVICE_URL ??
      'http://localhost:3001'
    );
  }

  private buildSuggestedProfile(
    userId: number,
    criteria: GigiExtractedCriteria,
  ): SuggestedRecipientPayload {
    const relationship = mapRelationshipCode(criteria.relationship);
    const name =
      criteria.recipientName?.trim() ||
      RELATIONSHIP_LABEL_MAP[relationship] ||
      'Người nhận';
    const gender = mapGenderCode(criteria.gender);
    const ageGroup = mapAgeGroup(criteria.ageRange);
    const interestSlugs = Array.from(
      new Set((criteria.interestSlugs ?? []).filter(Boolean)),
    );
    const avoidSlugs = Array.from(
      new Set((criteria.avoidSlugs ?? []).filter(Boolean)),
    );

    const payload: SuggestedRecipientPayload = {
      userId,
      name,
      relationship,
      gender,
      interestSlugs,
      avoidSlugs,
    };

    if (ageGroup) {
      payload.ageGroup = ageGroup;
    }

    if (
      typeof criteria.budgetMax === 'number' &&
      Number.isFinite(criteria.budgetMax) &&
      criteria.budgetMax >= 50000
    ) {
      payload.budgetMax = criteria.budgetMax;
      if (
        typeof criteria.budgetMin === 'number' &&
        Number.isFinite(criteria.budgetMin) &&
        criteria.budgetMin >= 0 &&
        criteria.budgetMin <= criteria.budgetMax
      ) {
        payload.budgetMin = criteria.budgetMin;
      }
    }

    const noteParts = ['Tạo từ GiGi AI chat'];
    if (criteria.occasion) {
      noteParts.push(`Dịp: ${criteria.occasion}`);
    }
    if (criteria.emotionalTone) {
      noteParts.push(`Cảm xúc: ${criteria.emotionalTone}`);
    }
    payload.notes = noteParts.join(' • ').slice(0, 500);

    return payload;
  }

  private matchExistingRecipients(
    existing: CrmRecipientSummary[],
    criteria: GigiExtractedCriteria,
  ): {
    status: 'MATCHED' | 'AMBIGUOUS' | 'NEW';
    matchReason?: 'NAME_MATCH' | 'RELATIONSHIP_MATCH';
    matched?: CrmRecipientSummary;
    candidates?: CrmRecipientSummary[];
  } {
    const normalizedRel = mapRelationshipCode(criteria.relationship);
    const normalizedTargetName = normalizeViText(criteria.recipientName ?? '');
    const properName = extractProperNamePart(criteria.recipientName);

    // Trường hợp 1: User nhắc tên riêng cụ thể (VD: "Mẹ Lan", "Bạn Minh", "Sếp Tuấn")
    if (properName) {
      const exactNameMatches = existing.filter(
        (r) => normalizeViText(r.name ?? '') === normalizedTargetName,
      );
      if (exactNameMatches.length === 1) {
        return {
          status: 'MATCHED',
          matchReason: 'NAME_MATCH',
          matched: exactNameMatches[0],
        };
      }
      if (exactNameMatches.length > 1) {
        return { status: 'AMBIGUOUS', candidates: exactNameMatches };
      }

      const tokenMatches = existing.filter((r) =>
        containsWholePhrase(normalizeViText(r.name ?? ''), properName),
      );
      if (tokenMatches.length === 1) {
        return {
          status: 'MATCHED',
          matchReason: 'NAME_MATCH',
          matched: tokenMatches[0],
        };
      }
      if (tokenMatches.length > 1) {
        const sameRelMatches =
          normalizedRel !== 'OTHER'
            ? tokenMatches.filter(
                (r) => r.relationship?.toUpperCase() === normalizedRel,
              )
            : tokenMatches;

        if (sameRelMatches.length === 1) {
          return {
            status: 'MATCHED',
            matchReason: 'NAME_MATCH',
            matched: sameRelMatches[0],
          };
        }
        return {
          status: 'AMBIGUOUS',
          candidates: sameRelMatches.length > 0 ? sameRelMatches : tokenMatches,
        };
      }

      // Có tên riêng nhưng không trùng bất kỳ ai trong CRM -> đối tượng MỚI hoàn toàn
      return { status: 'NEW' };
    }

    // Trường hợp 2: User chỉ nêu danh xưng chung (VD: "mẹ", "bạn bè", "sếp")
    const relMatches =
      normalizedRel !== 'OTHER'
        ? existing.filter(
            (r) => r.relationship?.toUpperCase() === normalizedRel,
          )
        : existing.filter(
            (r) =>
              normalizedTargetName !== '' &&
              normalizeViText(r.name ?? '') === normalizedTargetName,
          );

    if (relMatches.length === 1) {
      return {
        status: 'MATCHED',
        matchReason: 'RELATIONSHIP_MATCH',
        matched: relMatches[0],
      };
    }
    if (relMatches.length > 1) {
      return { status: 'AMBIGUOUS', candidates: relMatches };
    }

    return { status: 'NEW' };
  }

  async resolveFromCriteria(
    params: ResolveRecipientParams,
  ): Promise<ChatRecipientResolution> {
    const { userId, criteria, autoCreate = true } = params;

    if (
      !userId ||
      userId <= 0 ||
      (!criteria.relationship && !criteria.recipientName)
    ) {
      return { status: 'SKIPPED', autoCreated: false };
    }

    const suggestedProfile = this.buildSuggestedProfile(userId, criteria);

    if (!this.resilientHttp) {
      return {
        status: 'UNAVAILABLE',
        autoCreated: false,
        suggestedProfile,
        message: 'ResilientHttpService chưa được khởi tạo.',
      };
    }

    const userServiceUrl = this.getUserServiceUrl();
    const internalHeaders = { 'x-internal-service-name': 'matching-service' };

    let existingRecipients: CrmRecipientSummary[] = [];
    try {
      const listRes = await this.resilientHttp.request<unknown>({
        serviceName: 'user-service',
        url: `${userServiceUrl}/api/v1/recipients?userId=${userId}`,
        method: 'GET',
        headers: internalHeaders,
        timeoutMs: 2000,
        maxRetries: 1,
      });
      const unwrapped = unwrapData<unknown>(listRes.data);
      existingRecipients = Array.isArray(unwrapped)
        ? (unwrapped as CrmRecipientSummary[])
        : [];
    } catch (err: unknown) {
      this.logger.warn(
        `[ChatRecipientResolver] Không thể lấy danh sách hồ sơ của user #${userId} từ SVC-1: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return {
        status: 'UNAVAILABLE',
        autoCreated: false,
        suggestedProfile,
        message: 'Không thể kết nối dịch vụ hồ sơ người nhận lúc này.',
      };
    }

    const matchResult = this.matchExistingRecipients(
      existingRecipients,
      criteria,
    );

    if (matchResult.status === 'MATCHED' && matchResult.matched) {
      return {
        status: 'MATCHED_EXISTING',
        autoCreated: false,
        recipientId: matchResult.matched.id,
        recipient: matchResult.matched,
        matchReason: matchResult.matchReason,
      };
    }

    if (matchResult.status === 'AMBIGUOUS' && matchResult.candidates) {
      return {
        status: 'AMBIGUOUS',
        autoCreated: false,
        candidates: matchResult.candidates.map((c) => ({
          id: c.id,
          name: c.name,
          relationship: c.relationship,
        })),
        suggestedProfile,
        message:
          'Tìm thấy nhiều hồ sơ phù hợp trong danh bạ của bạn, vui lòng chọn đúng người nhận.',
      };
    }

    if (!autoCreate) {
      return {
        status: 'NEEDS_CREATION',
        autoCreated: false,
        suggestedProfile,
      };
    }

    try {
      const createRes = await this.resilientHttp.request<unknown>({
        serviceName: 'user-service',
        url: `${userServiceUrl}/api/v1/recipients`,
        method: 'POST',
        headers: internalHeaders,
        body: suggestedProfile,
        timeoutMs: 2500,
        maxRetries: 0,
      });
      const created = unwrapData<CrmRecipientSummary>(createRes.data);
      return {
        status: 'CREATED_NEW',
        autoCreated: true,
        recipientId: created.id,
        recipient: created,
      };
    } catch (err: unknown) {
      if (err instanceof HttpException && err.getStatus() === 403) {
        const quotaMsg =
          extractErrorMessage(err) ??
          'Bạn đã đạt giới hạn số hồ sơ người nhận theo gói hiện tại.';
        this.logger.warn(
          `[ChatRecipientResolver] User #${userId} đạt giới hạn tạo hồ sơ: ${quotaMsg}`,
        );
        return {
          status: 'QUOTA_EXCEEDED',
          autoCreated: false,
          suggestedProfile,
          message: quotaMsg,
        };
      }

      this.logger.warn(
        `[ChatRecipientResolver] Tự động tạo hồ sơ cho user #${userId} thất bại: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return {
        status: 'UNAVAILABLE',
        autoCreated: false,
        suggestedProfile,
        message: 'Không thể tự động tạo hồ sơ người nhận lúc này.',
      };
    }
  }
}
