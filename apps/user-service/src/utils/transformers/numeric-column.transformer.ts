import { ValueTransformer } from 'typeorm';

/**
 * Driver `pg` trả cột `NUMERIC` dưới dạng chuỗi để tránh mất độ chính xác.
 * Các cột tiền tệ `NUMERIC(12,0)` của GiftMatch luôn nằm trong phạm vi an toàn của `number`,
 * nên chuyển về `number` khi đọc để API trả kiểu số nhất quán.
 */
export const numericColumnTransformer: ValueTransformer = {
  to: (value: number | null | undefined): number | null | undefined => value,
  from: (value: string | number | null): number | null =>
    value === null || value === undefined ? null : Number(value),
};
