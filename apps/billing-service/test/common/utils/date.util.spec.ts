import {
  addCalendarDays,
  BILLING_CALENDAR_TIME_ZONE,
  diffCalendarDays,
  getTimeZoneOffsetMs,
  isValidCalendarDate,
  startOfCalendarDayUtc,
  toCalendarDate,
  toUtcIsoString,
} from '../../../src/common/utils/date.util';

describe('date.util (Asia/Ho_Chi_Minh calendar, UTC timestamps)', () => {
  it('should use Asia/Ho_Chi_Minh as billing calendar time zone', () => {
    expect(BILLING_CALENDAR_TIME_ZONE).toBe('Asia/Ho_Chi_Minh');
  });

  it('should roll calendar date at 17:00 UTC (00:00 Vietnam time)', () => {
    expect(toCalendarDate(new Date('2026-11-07T16:59:59.999Z'))).toBe(
      '2026-11-07',
    );
    expect(toCalendarDate(new Date('2026-11-07T17:00:00.000Z'))).toBe(
      '2026-11-08',
    );
  });

  it('should differ from naive UTC slicing near midnight', () => {
    const instant = new Date('2026-12-31T18:30:00.000Z');

    expect(instant.toISOString().slice(0, 10)).toBe('2026-12-31');
    expect(toCalendarDate(instant)).toBe('2027-01-01');
  });

  it('should compute start of Vietnam day as UTC instant', () => {
    expect(startOfCalendarDayUtc('2026-11-08').toISOString()).toBe(
      '2026-11-07T17:00:00.000Z',
    );
    expect(
      getTimeZoneOffsetMs(new Date('2026-06-01T00:00:00Z'), 'Asia/Ho_Chi_Minh'),
    ).toBe(7 * 60 * 60 * 1000);
  });

  it('should add and diff calendar days across month and leap-year boundaries', () => {
    expect(addCalendarDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addCalendarDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addCalendarDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(diffCalendarDays('2026-11-01', '2026-11-08')).toBe(7);
    expect(diffCalendarDays('2026-11-08', '2026-11-07')).toBe(-1);
  });

  it('should validate calendar dates strictly', () => {
    expect(isValidCalendarDate('2026-02-28')).toBe(true);
    expect(isValidCalendarDate('2026-02-29')).toBe(false);
    expect(isValidCalendarDate('2026-2-1')).toBe(false);
    expect(() => addCalendarDays('2026-13-01', 1)).toThrow(RangeError);
    expect(() => addCalendarDays('2026-01-01', 1.5)).toThrow(RangeError);
  });

  it('should serialize API timestamps as UTC ISO strings and reject invalid dates', () => {
    expect(toUtcIsoString(new Date(Date.UTC(2026, 10, 8, 2, 0, 0)))).toBe(
      '2026-11-08T02:00:00.000Z',
    );
    expect(() => toUtcIsoString(new Date('invalid'))).toThrow(RangeError);
    expect(() => toCalendarDate(new Date('invalid'))).toThrow(RangeError);
  });
});
