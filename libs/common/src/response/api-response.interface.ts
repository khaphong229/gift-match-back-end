import { SetMetadata } from '@nestjs/common';

export const BYPASS_RESPONSE_TRANSFORM_KEY = 'BYPASS_RESPONSE_TRANSFORM';
export const RESPONSE_MESSAGE_KEY = 'RESPONSE_MESSAGE';

/**
 * Decorator đánh dấu endpoint không áp dụng bọc chuẩn hóa response
 * (Thích hợp cho export file binary, download CSV/PDF, redirect, hoặc webhook từ cổng thanh toán bên thứ ba).
 */
export const BypassResponseTransform = () =>
  SetMetadata(BYPASS_RESPONSE_TRANSFORM_KEY, true);

/**
 * Decorator tùy biến thông điệp (message) trả về cho Frontend khi thành công.
 * Ví dụ: @ResponseMessage('Tạo sản phẩm thành công')
 */
export const ResponseMessage = (message: string) =>
  SetMetadata(RESPONSE_MESSAGE_KEY, message);

/**
 * Metadata thông tin phân trang chuẩn cho FE
 */
export interface PaginationMeta {
  page: number;
  limit: number;
  totalItems: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

/**
 * Dạng dữ liệu trả về cho danh sách có phân trang
 */
export interface PaginatedResult<T> {
  items: T[];
  meta: PaginationMeta;
}

/**
 * Cấu trúc Response chuẩn trả về cho Frontend khi THÀNH CÔNG (2xx)
 */
export interface ApiSuccessResponse<T> {
  success: true;
  statusCode: number;
  message: string;
  data: T;
  meta?: PaginationMeta;
}

/**
 * Chi tiết lỗi chuẩn hóa
 */
export interface ApiErrorDetail {
  errorCode: string;
  message: string;
  details?: Record<string, unknown> | string[];
}

/**
 * Cấu trúc Response chuẩn trả về cho Frontend khi THẤT BẠI (4xx, 5xx)
 */
export interface ApiErrorResponse {
  success: false;
  statusCode: number;
  error: ApiErrorDetail;
  path: string;
}
