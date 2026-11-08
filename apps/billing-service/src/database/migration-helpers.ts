import { QueryRunner } from 'typeorm';

/**
 * Tiện ích an toàn cho migration Billing.
 * Đặt NGOÀI thư mục `migrations/` để TypeORM không nạp nhầm như một migration.
 */

export class BillingMigrationGuardError extends Error {
  constructor(code: string, detail: string) {
    super(`[${code}] ${detail}`);
    this.name = 'BillingMigrationGuardError';
  }
}

function readCount(rows: unknown): number {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new BillingMigrationGuardError(
      'BILLING_MIGRATION_COUNT_FAILED',
      'Truy vấn đếm không trả kết quả',
    );
  }
  const first: unknown = rows[0];
  if (typeof first !== 'object' || first === null || !('count' in first)) {
    throw new BillingMigrationGuardError(
      'BILLING_MIGRATION_COUNT_FAILED',
      'Truy vấn đếm phải trả cột "count"',
    );
  }
  const raw: unknown = (first as { count: unknown }).count;
  const value = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isSafeInteger(value)) {
    throw new BillingMigrationGuardError(
      'BILLING_MIGRATION_COUNT_FAILED',
      'Giá trị đếm không hợp lệ',
    );
  }
  return value;
}

/** Chạy câu `SELECT count(*) AS count ...` và trả về số nguyên. */
export async function countRows(
  queryRunner: QueryRunner,
  countSql: string,
): Promise<number> {
  const rows: unknown = await queryRunner.query(countSql);
  return readCount(rows);
}

/**
 * Kiểm tra dữ liệu TRƯỚC khi thêm NOT NULL/UNIQUE/CHECK: nếu có dòng vi phạm thì dừng migration
 * (transaction rollback) thay vì sửa/xoá dữ liệu.
 */
export async function assertNoViolations(
  queryRunner: QueryRunner,
  countSql: string,
  description: string,
): Promise<void> {
  const count = await countRows(queryRunner, countSql);
  if (count > 0) {
    throw new BillingMigrationGuardError(
      'BILLING_MIGRATION_PRECHECK_FAILED',
      `${description}: ${count} dòng vi phạm. Cần đối soát thủ công trước khi chạy lại.`,
    );
  }
}

/**
 * Chặn `down` nếu rollback sẽ làm mất dữ liệu đã phát sinh (không xoá dữ liệu production).
 */
export async function assertSafeToRollback(
  queryRunner: QueryRunner,
  countSql: string,
  description: string,
): Promise<void> {
  const count = await countRows(queryRunner, countSql);
  if (count > 0) {
    throw new BillingMigrationGuardError(
      'BILLING_MIGRATION_DOWN_REFUSED',
      `${description}: còn ${count} dòng dữ liệu. Hãy archive/đối soát thủ công trước khi revert.`,
    );
  }
}
