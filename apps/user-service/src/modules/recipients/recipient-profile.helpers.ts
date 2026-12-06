import { RecipientResponseDto } from './dto/recipient-response.dto';
import { RecipientEntity } from './entities/recipient.entity';
import { RecipientTagPreference } from './entities/recipient-tag.entity';

/** Hồ sơ đạt từ ngưỡng này trở lên sẽ được SVC-5 thưởng +50 Coin (tối đa 1 lần). */
export const RECIPIENT_COMPLETION_REWARD_THRESHOLD = 80;

const MAX_TAG_LABEL_LENGTH = 100;
const MAX_SIZE_ENTRIES = 20;
const MAX_SIZE_KEY_LENGTH = 30;
const MAX_SIZE_VALUE_LENGTH = 30;

export interface RecipientCompletenessInput {
  ageGroup: string | null;
  interestCount: number;
  budgetMax: number | null;
}

/**
 * Điểm hoàn thiện hồ sơ: tên + quan hệ (bắt buộc) = 40, nhóm tuổi +20,
 * có ít nhất 1 sở thích +25, có ngân sách tối đa +15.
 */
export function calculateRecipientCompleteness(
  input: RecipientCompletenessInput,
): number {
  return Math.min(
    100,
    40 +
      (input.ageGroup ? 20 : 0) +
      (input.interestCount > 0 ? 25 : 0) +
      (input.budgetMax ? 15 : 0),
  );
}

export function emptyToNull(value: string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Chuẩn hóa slug: cắt khoảng trắng, viết thường, bỏ rỗng và bỏ trùng (giữ thứ tự gửi lên). */
export function normalizeTagSlugs(
  slugs: string[] | null | undefined,
): string[] {
  const seen = new Set<string>();
  for (const raw of slugs ?? []) {
    const slug = raw.trim().toLowerCase();
    if (slug.length > 0) {
      seen.add(slug);
    }
  }
  return Array.from(seen);
}

export function findConflictingTagSlugs(
  interestSlugs: string[],
  avoidSlugs: string[],
): string[] {
  const avoidSet = new Set(avoidSlugs);
  return interestSlugs.filter((slug) => avoidSet.has(slug));
}

/** Nhãn hiển thị mặc định khi client chỉ gửi slug, ví dụ `tra-thao-moc` → `Tra thao moc`. */
export function slugToTagLabel(slug: string): string {
  const words = slug.replace(/[-_]+/g, ' ').trim();
  const label =
    words.length > 0 ? words.charAt(0).toUpperCase() + words.slice(1) : slug;
  return label.slice(0, MAX_TAG_LABEL_LENGTH);
}

export function tagLabelKey(
  preferenceType: RecipientTagPreference,
  slug: string,
): string {
  return `${preferenceType}:${slug}`;
}

export function normalizeFavoriteBrands(
  brands: string[] | null | undefined,
): string[] {
  const seen = new Set<string>();
  for (const raw of brands ?? []) {
    const brand = raw.trim();
    if (brand.length > 0) {
      seen.add(brand);
    }
  }
  return Array.from(seen);
}

/** Chỉ giữ các cặp key → value dạng chuỗi/số ngắn gọn, bỏ mọi giá trị lồng nhau. */
export function normalizeSizes(
  sizes: Record<string, unknown> | null | undefined,
): Record<string, string> {
  const normalized: Record<string, string> = {};
  if (!sizes) {
    return normalized;
  }
  for (const [rawKey, rawValue] of Object.entries(sizes)) {
    if (Object.keys(normalized).length >= MAX_SIZE_ENTRIES) {
      break;
    }
    const key = rawKey.trim().slice(0, MAX_SIZE_KEY_LENGTH);
    if (
      key.length === 0 ||
      (typeof rawValue !== 'string' && typeof rawValue !== 'number')
    ) {
      continue;
    }
    const value = String(rawValue).trim().slice(0, MAX_SIZE_VALUE_LENGTH);
    if (value.length > 0) {
      normalized[key] = value;
    }
  }
  return normalized;
}

export function getRecipientTagSlugs(
  recipient: RecipientEntity,
  preferenceType: RecipientTagPreference,
): string[] {
  return (recipient.tags ?? [])
    .filter((tag) => tag.preferenceType === preferenceType)
    .map((tag) => tag.tagSlug)
    .sort((a, b) => a.localeCompare(b));
}

export function toRecipientResponse(
  recipient: RecipientEntity,
): RecipientResponseDto {
  const giftedProductIds = Array.from(
    new Set(
      (recipient.giftHistory ?? [])
        .map((history) => history.productId)
        .filter((productId): productId is number => productId !== null),
    ),
  );

  return {
    id: recipient.id,
    userId: recipient.userId,
    name: recipient.name,
    relationship: recipient.relationship,
    gender: recipient.gender,
    birthday: recipient.birthDate,
    isLunarBirthDate: recipient.isLunarBirthDate,
    ageGroup: recipient.ageGroup,
    interestSlugs: getRecipientTagSlugs(recipient, 'INTEREST'),
    avoidSlugs: getRecipientTagSlugs(recipient, 'AVOID'),
    favoriteBrands: recipient.favoriteBrands ?? [],
    sizes: normalizeSizes(recipient.sizes),
    budgetMin: recipient.budgetMin,
    budgetMax: recipient.budgetMax,
    notes: recipient.personalNotes,
    avoidNotes: recipient.avoidNotes,
    completenessScore: recipient.completenessScore,
    isCompletionRewarded: recipient.isCompletionRewarded,
    giftedProductIds,
    createdAt: recipient.createdAt.toISOString(),
    updatedAt: recipient.updatedAt.toISOString(),
  };
}
