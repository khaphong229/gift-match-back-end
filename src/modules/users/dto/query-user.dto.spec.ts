import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { QueryUserDto } from './query-user.dto';

describe('QueryUserDto', () => {
  it('should apply default page and limit and parse valid JSON filters and sort', () => {
    const dto = plainToInstance(QueryUserDto, {
      page: '',
      limit: '',
      filters: JSON.stringify({ roles: [{ id: 1 }] }),
      sort: JSON.stringify([{ orderBy: 'id', order: 'DESC' }]),
    });

    expect(dto.page).toBe(1);
    expect(dto.limit).toBe(10);
    expect(dto.filters?.roles?.[0]?.id).toBe(1);
    expect(dto.sort?.[0]?.orderBy).toBe('id');
    expect(dto.sort?.[0]?.order).toBe('DESC');
  });

  it('should safely ignore malformed JSON in filters and sort without throwing', () => {
    const dto = plainToInstance(QueryUserDto, {
      filters: '{invalid-json',
      sort: '[invalid-json',
    });

    expect(dto.filters).toBeUndefined();
    expect(dto.sort).toBeUndefined();
  });
});
