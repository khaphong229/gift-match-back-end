import type { ValueTransformer } from 'typeorm';

/** Postgres BIGINT được driver `pg` trả về dạng string → đổi lại number (id < 2^53 nên an toàn) */
export const bigintToNumber: ValueTransformer = {
  to: (value: number | null | undefined) => value,
  from: (value: string | number | null) =>
    value === null || value === undefined ? value : Number(value),
};

/** Cột TIME trả về "08:00:00" → domain dùng "08:00" */
export const timeToHHmm: ValueTransformer = {
  to: (value: string | null | undefined) => value,
  from: (value: string | null) =>
    typeof value === 'string' ? value.slice(0, 5) : value,
};
