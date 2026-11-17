/**
 * Chuẩn hóa kết quả trả về từ `EntityManager.query()` cho các câu lệnh
 * `UPDATE ... RETURNING`, `DELETE ... RETURNING` hoặc `WITH ... UPDATE ... RETURNING`.
 *
 * Trên PostgreSQL thật, `PostgresQueryRunner.query()` của TypeORM 0.3.x trả về
 * tuple `[rows, rowCount]` khi `raw.command === 'UPDATE' | 'DELETE'`, trong khi
 * `INSERT ... RETURNING` và bộ giả lập in-memory trong test trả về trực tiếp `rows`.
 */
export function unwrapReturningRows<T>(raw: unknown): T[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  if (
    raw.length === 2 &&
    Array.isArray(raw[0]) &&
    (typeof raw[1] === 'number' || raw[1] === undefined)
  ) {
    return raw[0] as T[];
  }
  return raw as T[];
}
