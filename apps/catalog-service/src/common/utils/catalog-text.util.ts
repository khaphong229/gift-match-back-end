export function escapeLikePattern(raw: string): string {
  return raw.replace(/[\\%_]/g, '\\$&');
}

export function parseCsvFilterParam(raw?: string): string[] {
  if (!raw) {
    return [];
  }
  const unique = new Set<string>();
  for (const part of raw.split(',')) {
    const normalized = part.trim().toLowerCase();
    if (normalized.length > 0) {
      unique.add(normalized);
    }
  }
  return [...unique];
}

export function slugifyCatalogText(input: string): string {
  const ascii = input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
  const slug = ascii.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug.length > 0 ? slug : 'san-pham';
}

export function buildUniqueProductSlug(name: string, sku: string): string {
  const skuSuffix = sku.trim().toLowerCase().slice(0, 64);
  const maxBaseLength = Math.max(16, 220 - skuSuffix.length - 1);
  const rawBase = slugifyCatalogText(name)
    .slice(0, maxBaseLength)
    .replace(/-+$/g, '');
  const base = rawBase.length > 0 ? rawBase : 'san-pham';
  return `${base}-${skuSuffix}`.slice(0, 220);
}
