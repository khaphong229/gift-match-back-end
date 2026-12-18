import { slugifyCatalogText } from './catalog-text.util';

const SHOPEE_LEGACY_CDN_PATTERN = /^https?:\/\/cf\.shopee\.vn\/file\/(.+)$/i;
const SHOPEE_LEGACY_PRODUCT_URL_PATTERN =
  /^https?:\/\/(?:www\.)?shopee\.vn\/product\/(\d+)\/(\d+)\/?(\?.*)?$/i;
const LAZADA_LEGACY_PRODUCT_URL_PATTERN =
  /^https?:\/\/(?:www\.)?lazada\.vn\/products\/pdp-i(\d+)\.html(\?.*)?$/i;
const TIKTOK_PRODUCT_URL_PATTERN =
  /^https?:\/\/(?:www\.|shop\.)?tiktok\.com\/view\/product\/(\d{10,25})\/?(\?.*)?$/i;

const MARKETPLACE_HTTP_IMAGE_HOST_PATTERN =
  /^http:\/\/((?:[^/]+\.)?(?:susercontent\.com|slatic\.net|lazcdn\.com|lazada\.com\.my|tikicdn\.com|shopee\.vn|lazada\.vn|hstatic\.net|dktcdn\.net|shopify\.com)\/.+)$/i;

export const RELATIONSHIP_SLUG_ALIAS_GROUPS: ReadonlyArray<readonly string[]> =
  [
    ['mother', 'me'],
    ['father', 'bo'],
    ['partner', 'nguoi-yeu', 'vo-chong'],
    ['friend', 'ban-be'],
    ['boss', 'sep', 'cap-tren'],
    ['colleague', 'dong-nghiep'],
    ['teacher', 'thay-co'],
  ];

export const LEGACY_ENGLISH_TO_VIETNAMESE_RELATIONSHIP_SLUG: Readonly<
  Record<string, string>
> = {
  mother: 'me',
  father: 'bo',
  partner: 'nguoi-yeu',
  friend: 'ban-be',
  boss: 'sep',
  colleague: 'dong-nghiep',
  teacher: 'thay-co',
};

const RELATIONSHIP_ALIAS_MAP = new Map<string, readonly string[]>();
for (const group of RELATIONSHIP_SLUG_ALIAS_GROUPS) {
  for (const slug of group) {
    RELATIONSHIP_ALIAS_MAP.set(slug, group);
  }
}

/**
 * Mở rộng danh sách slug quan hệ để hỗ trợ cả slug tiếng Anh cũ (`mother`, `friend`, ...)
 * và slug tiếng Việt chuẩn (`me`, `ban-be`, ...).
 */
export function expandCatalogTagSlugs(slugs: readonly string[]): string[] {
  const expanded = new Set<string>();
  for (const raw of slugs) {
    const normalized = raw.trim().toLowerCase();
    if (!normalized) {
      continue;
    }
    expanded.add(normalized);
    const aliases = RELATIONSHIP_ALIAS_MAP.get(normalized);
    if (aliases) {
      for (const alias of aliases) {
        expanded.add(alias);
      }
    }
  }
  return Array.from(expanded);
}

/**
 * Chuẩn hóa URL ảnh sản phẩm catalog:
 * - Chuyển host Shopee CDN cũ `cf.shopee.vn/file/...` sang `down-vn.img.susercontent.com/file/...`
 * - Nâng cấp `http://` sang `https://` cho các CDN TMĐT quen thuộc
 */
export function normalizeCatalogImageUrl(
  rawUrl: string | null | undefined,
): string {
  const trimmed = rawUrl?.trim() ?? '';
  if (!trimmed) {
    return '';
  }

  const shopeeMatch = SHOPEE_LEGACY_CDN_PATTERN.exec(trimmed);
  if (shopeeMatch) {
    return `https://down-vn.img.susercontent.com/file/${shopeeMatch[1]}`;
  }

  const httpMarketplaceMatch =
    MARKETPLACE_HTTP_IMAGE_HOST_PATTERN.exec(trimmed);
  if (httpMarketplaceMatch) {
    return `https://${httpMarketplaceMatch[1]}`;
  }

  return trimmed;
}

/**
 * Chuẩn hóa URL affiliate cũ về định dạng trang chi tiết sản phẩm canonical của sàn
 * (chỉ chuyển đổi các pattern legacy cụ thể, giữ nguyên URL tùy chỉnh / affiliate chuẩn):
 * - `shopee.vn/product/<shopId>/<itemId>` -> `shopee.vn/<slug>-i.<shopId>.<itemId>`
 * - `lazada.vn/products/pdp-i<itemId>.html` -> `www.lazada.vn/products/<slug>-i<itemId>.html`
 */
export function normalizeCatalogAffiliateUrl(
  rawUrl: string | null | undefined,
  productName?: string | null,
): string {
  const trimmed = rawUrl?.trim() ?? '';
  if (!trimmed) {
    return '';
  }

  const safeSlug =
    slugifyCatalogText(productName?.trim() || 'san-pham-giftmatch').slice(
      0,
      80,
    ) || 'san-pham-giftmatch';

  const shopeeMatch = SHOPEE_LEGACY_PRODUCT_URL_PATTERN.exec(trimmed);
  if (shopeeMatch) {
    const [, shopId, itemId, query = ''] = shopeeMatch;
    return `https://shopee.vn/${safeSlug}-i.${shopId}.${itemId}${query}`;
  }

  const lazadaMatch = LAZADA_LEGACY_PRODUCT_URL_PATTERN.exec(trimmed);
  if (lazadaMatch) {
    const [, itemId, query = ''] = lazadaMatch;
    return `https://www.lazada.vn/products/${safeSlug}-i${itemId}.html${query}`;
  }

  const tiktokMatch = TIKTOK_PRODUCT_URL_PATTERN.exec(trimmed);
  if (tiktokMatch) {
    const [, productId] = tiktokMatch;
    try {
      const parsed = new URL(trimmed);
      parsed.protocol = 'https:';
      parsed.hostname = 'shop.tiktok.com';
      parsed.pathname = `/view/product/${productId}`;
      if (!parsed.searchParams.get('region')) {
        parsed.searchParams.set('region', 'VN');
      }
      if (!parsed.searchParams.get('locale')) {
        parsed.searchParams.set('locale', 'vi-VN');
      }
      return parsed.toString();
    } catch {
      return `https://shop.tiktok.com/view/product/${productId}?region=VN&locale=vi-VN`;
    }
  }

  return trimmed;
}
