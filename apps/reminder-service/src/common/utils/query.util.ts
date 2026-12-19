/** Query string → số nguyên (undefined nếu thiếu / không phải số) */
export function toOptionalInt(
  value?: string | number | null,
): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** Phân trang mảng trong bộ nhớ */
export function paginate<T>(list: T[], page = 1, limit = 20) {
  const start = (page - 1) * limit;
  return {
    items: list.slice(start, start + limit),
    total: list.length,
    page,
    limit,
  };
}
