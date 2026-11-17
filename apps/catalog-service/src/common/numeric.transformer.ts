import { ValueTransformer } from 'typeorm';

export interface NumericTransformerOptions {
  integerOnly?: boolean;
}

const STRICT_DECIMAL_PATTERN = /^-?\d+(\.\d+)?$/;
const STRICT_INTEGRAL_PATTERN = /^-?\d+(\.0+)?$/;

/**
 * Chuyển đổi an toàn cột PostgreSQL NUMERIC/BIGINT giữa chuỗi driver `pg` và TypeScript `number`.
 * Chặn chuỗi rỗng, ký hiệu khoa học (1e5) và tràn số nguyên > Number.MAX_SAFE_INTEGER.
 */
export class NumericTransformer implements ValueTransformer {
  constructor(private readonly options: NumericTransformerOptions = {}) {}

  to(
    value: number | string | null | undefined,
  ): string | number | null | undefined {
    if (value === null || value === undefined) {
      return value;
    }

    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!STRICT_DECIMAL_PATTERN.test(trimmed)) {
        throw new RangeError(
          'Giá trị chuỗi số lưu vào catalog_db không hợp lệ',
        );
      }
      if (this.options.integerOnly && !STRICT_INTEGRAL_PATTERN.test(trimmed)) {
        throw new RangeError(
          'Cột số nguyên (NUMERIC(12,0)/BIGINT) không chấp nhận phần thập phân',
        );
      }
      const parsed = Number(trimmed);
      if (!Number.isFinite(parsed)) {
        throw new RangeError('Giá trị số lưu vào catalog_db vượt giới hạn');
      }
      if (this.options.integerOnly && !Number.isSafeInteger(parsed)) {
        throw new RangeError(
          'Số nguyên lưu vào catalog_db vượt phạm vi an toàn (MAX_SAFE_INTEGER)',
        );
      }
      return trimmed;
    }

    if (typeof value === 'number') {
      if (!Number.isFinite(value)) {
        throw new RangeError('Giá trị số lưu vào catalog_db không hợp lệ');
      }
      if (this.options.integerOnly) {
        if (!Number.isInteger(value)) {
          throw new RangeError(
            'Cột số nguyên (NUMERIC(12,0)/BIGINT) không chấp nhận phần thập phân',
          );
        }
        if (!Number.isSafeInteger(value)) {
          throw new RangeError(
            'Số nguyên lưu vào catalog_db vượt phạm vi an toàn (MAX_SAFE_INTEGER)',
          );
        }
      }
      return value === 0 ? 0 : value;
    }

    throw new TypeError('Kiểu dữ liệu truyền vào cột số không hợp lệ');
  }

  from(value: string | number | null | undefined): number | null {
    if (value === null || value === undefined) {
      return null;
    }

    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (!STRICT_DECIMAL_PATTERN.test(trimmed)) {
        throw new RangeError(
          'Giá trị NUMERIC đọc từ catalog_db không đúng định dạng',
        );
      }
      if (this.options.integerOnly && !STRICT_INTEGRAL_PATTERN.test(trimmed)) {
        throw new RangeError(
          'Cột số nguyên đọc từ catalog_db chứa phần thập phân không hợp lệ',
        );
      }
      const parsed = Number(trimmed);
      if (!Number.isFinite(parsed)) {
        throw new RangeError('Giá trị NUMERIC đọc từ catalog_db không hữu hạn');
      }
      if (this.options.integerOnly && !Number.isSafeInteger(parsed)) {
        throw new RangeError(
          'Giá trị số nguyên đọc từ catalog_db vượt phạm vi an toàn (MAX_SAFE_INTEGER)',
        );
      }
      return parsed === 0 ? 0 : parsed;
    }

    if (typeof value === 'number') {
      if (!Number.isFinite(value)) {
        throw new RangeError('Giá trị số đọc từ catalog_db không hữu hạn');
      }
      if (this.options.integerOnly && !Number.isSafeInteger(value)) {
        throw new RangeError(
          'Giá trị số nguyên đọc từ catalog_db vượt phạm vi an toàn (MAX_SAFE_INTEGER)',
        );
      }
      return value === 0 ? 0 : value;
    }

    throw new TypeError('Kiểu dữ liệu đọc từ DB không hợp lệ cho cột số');
  }
}

export const integerNumericTransformer = new NumericTransformer({
  integerOnly: true,
});

export const decimalNumericTransformer = new NumericTransformer({
  integerOnly: false,
});

export const numericTransformer = decimalNumericTransformer;
