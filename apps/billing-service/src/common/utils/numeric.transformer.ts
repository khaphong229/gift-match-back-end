import { ValueTransformer } from 'typeorm';

/**
 * Giá trị số đọc từ PostgreSQL NUMERIC/BIGINT.
 * - `number`: chỉ khi giá trị là số nguyên an toàn (Number.isSafeInteger).
 * - `string`: mọi trường hợp còn lại (số lẻ thập phân hoặc vượt 2^53-1) để bảo toàn độ chính xác.
 */
export type DbNumericValue = number | string;

/** Giá trị lớn nhất của cột NUMERIC(12,0) (số tiền VND trong billing_db). */
export const VND_NUMERIC_12_0_MAX = 999_999_999_999;

const NUMERIC_PATTERN = /^-?\d+(\.\d+)?$/;
const INTEGRAL_PATTERN = /^-?\d+(\.0+)?$/;

export interface NumericTransformerOptions {
  /** Cột BIGINT/BIGSERIAL hoặc NUMERIC(p,0): từ chối ghi số lẻ thập phân. */
  integerOnly: boolean;
}

/**
 * Chuẩn hoá giá trị từ driver `pg` (NUMERIC/INT8 trả về dạng string).
 */
export function normalizeDbNumeric(value: string | number): DbNumericValue {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new RangeError('Giá trị số đọc từ DB không hữu hạn');
    }
    return value;
  }
  const trimmed = value.trim();
  if (!NUMERIC_PATTERN.test(trimmed)) {
    throw new RangeError('Giá trị NUMERIC đọc từ DB không đúng định dạng');
  }
  if (INTEGRAL_PATTERN.test(trimmed)) {
    const asNumber = Number(trimmed);
    if (Number.isSafeInteger(asNumber)) {
      // Tránh trả về -0
      return asNumber === 0 ? 0 : asNumber;
    }
  }
  return trimmed;
}

/**
 * Chuẩn hoá giá trị ghi xuống DB thành chuỗi thập phân chính xác.
 */
export function serializeDbNumeric(
  value: number | string | bigint,
  options: NumericTransformerOptions,
): string {
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new RangeError('Không thể ghi số không hữu hạn xuống DB');
    }
    if (Number.isInteger(value)) {
      if (!Number.isSafeInteger(value)) {
        throw new RangeError(
          'Số nguyên vượt phạm vi an toàn; hãy truyền dạng string hoặc bigint',
        );
      }
      return value.toString();
    }
    if (options.integerOnly) {
      throw new RangeError('Cột chỉ chấp nhận số nguyên');
    }
    return value.toString();
  }
  const trimmed = value.trim();
  if (!NUMERIC_PATTERN.test(trimmed)) {
    throw new RangeError('Chuỗi số không đúng định dạng thập phân');
  }
  if (options.integerOnly && !INTEGRAL_PATTERN.test(trimmed)) {
    throw new RangeError('Cột chỉ chấp nhận số nguyên');
  }
  return trimmed;
}

/**
 * TypeORM transformer cho cột NUMERIC / BIGINT / BIGSERIAL.
 */
export class NumericColumnTransformer implements ValueTransformer {
  constructor(
    private readonly options: NumericTransformerOptions = {
      integerOnly: false,
    },
  ) {}

  to(value: unknown): string | null | undefined {
    if (value === null || value === undefined) {
      return value;
    }
    if (
      typeof value === 'number' ||
      typeof value === 'string' ||
      typeof value === 'bigint'
    ) {
      return serializeDbNumeric(value, this.options);
    }
    throw new TypeError('Kiểu dữ liệu không hợp lệ cho cột số');
  }

  from(value: unknown): DbNumericValue | null {
    if (value === null || value === undefined) {
      return null;
    }
    if (typeof value === 'number' || typeof value === 'string') {
      return normalizeDbNumeric(value);
    }
    throw new TypeError('Kiểu dữ liệu đọc từ DB không hợp lệ cho cột số');
  }
}

/** NUMERIC có phần thập phân (vd. probability_weight NUMERIC(5,2)). */
export const numericTransformer = new NumericColumnTransformer({
  integerOnly: false,
});

/** BIGINT/BIGSERIAL và NUMERIC(p,0) (vd. coin_ledger.id, price NUMERIC(12,0)). */
export const integerNumericTransformer = new NumericColumnTransformer({
  integerOnly: true,
});

/**
 * Transformer cho NUMERIC(p,0) với p <= 15 (vd. tiền VND NUMERIC(12,0)): luôn biểu diễn chính xác
 * bằng number, nên `from` trả `number` và ném lỗi nếu dữ liệu DB vượt phạm vi an toàn (không âm thầm làm tròn).
 */
export class SafeIntegerNumericTransformer implements ValueTransformer {
  to(value: unknown): string | null | undefined {
    return integerNumericTransformer.to(value);
  }

  from(value: unknown): number | null {
    const normalized = integerNumericTransformer.from(value);
    return normalized === null ? null : toSafeInteger(normalized);
  }
}

/** Số tiền VND NUMERIC(12,0): price, amount, amount_paid. */
export const vndAmountTransformer = new SafeIntegerNumericTransformer();

/**
 * Ép về số nguyên an toàn; ném lỗi nếu giá trị không thể biểu diễn chính xác bằng number.
 */
export function toSafeInteger(value: DbNumericValue, field = 'value'): number {
  const normalized =
    typeof value === 'number' ? value : normalizeDbNumeric(value);
  if (typeof normalized !== 'number' || !Number.isSafeInteger(normalized)) {
    throw new RangeError(`${field} không phải số nguyên an toàn`);
  }
  return normalized;
}

/**
 * Kiểm tra số tiền VND: số nguyên, >= 0, nằm trong NUMERIC(12,0) (không overflow).
 */
export function assertVndAmount(
  value: DbNumericValue,
  field = 'amount',
): number {
  const amount = toSafeInteger(value, field);
  if (amount < 0 || amount > VND_NUMERIC_12_0_MAX) {
    throw new RangeError(
      `${field} phải nằm trong khoảng 0..${VND_NUMERIC_12_0_MAX} VND`,
    );
  }
  return amount;
}
