/**
 * Tách chuỗi nhiều API key (ngăn cách bởi dấu phẩy, chấm phẩy hoặc khoảng trắng),
 * loại bỏ phần tử rỗng và trùng lặp để xoay vòng round-robin / failover.
 */
export function parseApiKeyList(
  ...rawValues: Array<string | undefined>
): string[] {
  const unique = new Set<string>();
  for (const raw of rawValues) {
    if (!raw) continue;
    for (const part of raw.split(/[\s,;]+/)) {
      const trimmed = part.trim();
      if (trimmed.length > 0) {
        unique.add(trimmed);
      }
    }
  }
  return Array.from(unique);
}

/**
 * Trả về danh sách key xoay vòng bắt đầu từ vị trí `cursor % keys.length`.
 */
export function getRotatedKeys(
  keys: string[],
  cursor: number,
): Array<{ key: string; index: number }> {
  if (keys.length === 0) return [];
  const start = ((cursor % keys.length) + keys.length) % keys.length;
  const rotated: Array<{ key: string; index: number }> = [];
  for (let offset = 0; offset < keys.length; offset++) {
    const index = (start + offset) % keys.length;
    rotated.push({ key: keys[index], index });
  }
  return rotated;
}
