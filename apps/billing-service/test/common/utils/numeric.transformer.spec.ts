import {
  assertVndAmount,
  integerNumericTransformer,
  normalizeDbNumeric,
  numericTransformer,
  toSafeInteger,
  VND_NUMERIC_12_0_MAX,
} from '../../../src/common/utils/numeric.transformer';

describe('NumericColumnTransformer', () => {
  it('should convert safe integer strings from pg to number', () => {
    expect(integerNumericTransformer.from('49000')).toBe(49000);
    expect(integerNumericTransformer.from('999999999999')).toBe(999999999999);
    expect(numericTransformer.from('45.00')).toBe(45);
    expect(numericTransformer.from('-0')).toBe(0);
  });

  it('should keep unsafe BIGINT values as exact strings', () => {
    expect(integerNumericTransformer.from('9007199254740993')).toBe(
      '9007199254740993',
    );
    expect(integerNumericTransformer.from('9223372036854775807')).toBe(
      '9223372036854775807',
    );
  });

  it('should keep non-integer NUMERIC values as strings to preserve precision', () => {
    expect(numericTransformer.from('12.50')).toBe('12.50');
    expect(numericTransformer.from('0.1')).toBe('0.1');
  });

  it('should pass through null and reject malformed DB values', () => {
    expect(numericTransformer.from(null)).toBeNull();
    expect(() => numericTransformer.from('1e5')).toThrow(RangeError);
    expect(() => numericTransformer.from({})).toThrow(TypeError);
  });

  it('should serialize values to exact decimal strings', () => {
    expect(integerNumericTransformer.to(399000)).toBe('399000');
    expect(integerNumericTransformer.to(BigInt('9223372036854775807'))).toBe(
      '9223372036854775807',
    );
    expect(integerNumericTransformer.to('9007199254740993')).toBe(
      '9007199254740993',
    );
    expect(numericTransformer.to(45.5)).toBe('45.5');
    expect(numericTransformer.to(null)).toBeNull();
    expect(numericTransformer.to(undefined)).toBeUndefined();
  });

  it('should reject unsafe numbers, NaN, decimals in integer columns and garbage strings', () => {
    expect(() => integerNumericTransformer.to(2 ** 53)).toThrow(RangeError);
    expect(() => integerNumericTransformer.to(Number.NaN)).toThrow(RangeError);
    expect(() => integerNumericTransformer.to(1.5)).toThrow(RangeError);
    expect(() => integerNumericTransformer.to('1.5')).toThrow(RangeError);
    expect(() => numericTransformer.to('12abc')).toThrow(RangeError);
    expect(() => numericTransformer.to(true)).toThrow(TypeError);
  });

  it('should round-trip VND amounts without overflow', () => {
    const stored = integerNumericTransformer.to(VND_NUMERIC_12_0_MAX);
    expect(stored).toBe('999999999999');
    expect(integerNumericTransformer.from(stored)).toBe(VND_NUMERIC_12_0_MAX);
  });
});

describe('VND helpers', () => {
  it('should accept valid VND amounts', () => {
    expect(assertVndAmount(0)).toBe(0);
    expect(assertVndAmount('49000')).toBe(49000);
    expect(assertVndAmount(VND_NUMERIC_12_0_MAX)).toBe(VND_NUMERIC_12_0_MAX);
  });

  it('should reject negative, fractional, oversized or unsafe VND amounts', () => {
    expect(() => assertVndAmount(-1)).toThrow(RangeError);
    expect(() => assertVndAmount(1.5)).toThrow(RangeError);
    expect(() => assertVndAmount(VND_NUMERIC_12_0_MAX + 1)).toThrow(RangeError);
    expect(() => assertVndAmount('9007199254740993')).toThrow(RangeError);
  });

  it('should expose toSafeInteger and normalizeDbNumeric consistently', () => {
    expect(toSafeInteger('120')).toBe(120);
    expect(() => toSafeInteger('12.5')).toThrow(RangeError);
    expect(normalizeDbNumeric(7)).toBe(7);
  });
});
