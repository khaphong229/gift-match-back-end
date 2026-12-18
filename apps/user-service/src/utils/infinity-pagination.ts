import { IPaginationOptions } from './types/pagination-options';
import { InfinityPaginationResponseDto } from './dto/infinity-pagination-response.dto';

/**
 * Đóng gói một trang dữ liệu thành response phân trang.
 *
 * Khi có `totalItems`, trả kèm `pagination` (trang hiện tại, số dòng, tổng bản ghi, tổng trang)
 * và tính `hasNextPage` chính xác; nếu không, suy ra từ việc trang có đủ `limit` phần tử.
 */
export const infinityPagination = <T>(
  data: T[],
  options: IPaginationOptions,
  totalItems?: number,
): InfinityPaginationResponseDto<T> => {
  if (totalItems === undefined) {
    return {
      data,
      hasNextPage: data.length === options.limit,
    };
  }

  const totalPages = Math.ceil(totalItems / options.limit);

  return {
    data,
    hasNextPage: options.page < totalPages,
    pagination: {
      currentPage: options.page,
      limit: options.limit,
      totalItems,
      totalPages,
    },
  };
};
