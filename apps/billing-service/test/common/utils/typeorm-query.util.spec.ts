import { unwrapReturningRows } from '../../../src/common/utils/typeorm-query.util';

describe('unwrapReturningRows', () => {
  it('should unwrap empty [rows, rowCount] tuple returned by TypeORM PostgresQueryRunner on UPDATE/DELETE RETURNING', () => {
    expect(unwrapReturningRows<{ id: string }>([[], 0])).toEqual([]);
  });

  it('should unwrap non-empty [rows, rowCount] tuple returned by TypeORM PostgresQueryRunner on UPDATE/DELETE RETURNING', () => {
    const rows = [{ id: 'row-1' }, { id: 'row-2' }];
    expect(unwrapReturningRows<{ id: string }>([rows, 2])).toEqual(rows);
  });

  it('should pass through flat row arrays returned by INSERT RETURNING or in-memory test harnesses', () => {
    const rows = [{ id: 'row-1' }, { id: 'row-2' }];
    expect(unwrapReturningRows<{ id: string }>(rows)).toEqual(rows);
    expect(unwrapReturningRows<{ id: string }>([])).toEqual([]);
  });

  it('should return an empty array for non-array values', () => {
    expect(unwrapReturningRows<{ id: string }>(null)).toEqual([]);
    expect(unwrapReturningRows<{ id: string }>(undefined)).toEqual([]);
  });
});
