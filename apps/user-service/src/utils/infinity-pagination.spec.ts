import { infinityPagination } from './infinity-pagination';

describe('infinityPagination', () => {
  it('should infer hasNextPage from a full page when totalItems is missing', () => {
    expect(infinityPagination([1, 2], { page: 1, limit: 2 })).toEqual({
      data: [1, 2],
      hasNextPage: true,
    });
  });

  it('should return pagination meta and report more pages when rows remain', () => {
    expect(infinityPagination([1, 2], { page: 1, limit: 2 }, 5)).toEqual({
      data: [1, 2],
      hasNextPage: true,
      pagination: { currentPage: 1, limit: 2, totalItems: 5, totalPages: 3 },
    });
  });

  it('should report no next page on a full last page', () => {
    expect(infinityPagination([3, 4], { page: 2, limit: 2 }, 4)).toEqual({
      data: [3, 4],
      hasNextPage: false,
      pagination: { currentPage: 2, limit: 2, totalItems: 4, totalPages: 2 },
    });
  });

  it('should return zero pages when there are no items', () => {
    expect(infinityPagination([], { page: 1, limit: 10 }, 0)).toEqual({
      data: [],
      hasNextPage: false,
      pagination: { currentPage: 1, limit: 10, totalItems: 0, totalPages: 0 },
    });
  });
});
