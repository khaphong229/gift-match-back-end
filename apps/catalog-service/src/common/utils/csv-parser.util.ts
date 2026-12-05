import { UnprocessableEntityException } from '@nestjs/common';

export const MAX_CSV_IMPORT_ROWS = 200;

export function sanitizeCsvText(raw: string): string {
  return raw
    .split('\n')
    .map((line) => line.trim().replace(/^[=+\-@\t\r]+/, ''))
    .join('\n')
    .trim();
}

export function parseCsvRecords(
  csvContent: string,
  maxRows = MAX_CSV_IMPORT_ROWS + 1,
): string[][] {
  const normalized = csvContent
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  let justClosedQuote = false;

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"' && normalized[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
        justClosedQuote = true;
      } else {
        cell += ch;
      }
      continue;
    }

    if (justClosedQuote) {
      if (ch === ',') {
        row.push(cell.trim());
        cell = '';
        justClosedQuote = false;
      } else if (ch === '\n') {
        row.push(cell.trim());
        if (row.some((col) => col.length > 0)) {
          rows.push(row);
          if (rows.length > maxRows) {
            return rows;
          }
        }
        row = [];
        cell = '';
        justClosedQuote = false;
      } else if (ch === ' ' || ch === '\t') {
        continue;
      } else {
        throw new UnprocessableEntityException({
          errorCode: 'INVALID_CSV_FORMAT',
          message:
            'Nội dung CSV có ký tự không hợp lệ ngay sau dấu ngoặc kép đóng.',
        });
      }
      continue;
    }

    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((col) => col.length > 0)) {
        rows.push(row);
        if (rows.length > maxRows) {
          return rows;
        }
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (inQuotes) {
    throw new UnprocessableEntityException({
      errorCode: 'INVALID_CSV_FORMAT',
      message: 'Nội dung CSV có dấu ngoặc kép chưa được đóng đúng định dạng.',
    });
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    if (row.some((col) => col.length > 0)) {
      rows.push(row);
    }
  }

  return rows;
}
