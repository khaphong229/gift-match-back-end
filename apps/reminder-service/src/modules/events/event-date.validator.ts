import { BadRequestException } from '@nestjs/common';
import type { CalendarType } from '../../common/types/reminder.types';
import {
  isValidSolarDate,
  validateLunarDate,
} from '../../common/utils/vietnamese-lunar.util';

/**
 * Rule 4xx bắt buộc của SVC-4: ngày sự kiện phải tồn tại.
 * - Âm lịch: tháng âm chỉ có 29 hoặc 30 ngày (ngày > 30, hoặc 30 trong tháng thiếu → lỗi).
 * - Dương lịch: ngày không có thật như 30/02, 31/04 → lỗi.
 * Cả 2 trường hợp trả 400 `INVALID_CALENDAR_DATE` (kèm `calendarType` để FE hiển thị đúng).
 */
export function validateCalendarDate(
  calendarType: CalendarType,
  day: number,
  month: number,
  year?: number,
  isLeap = false,
): void {
  if (calendarType === 'LUNAR') {
    const res = validateLunarDate(day, month, year ?? 2026, isLeap);
    if (!res.isValid) {
      throw new BadRequestException({
        errorCode: 'INVALID_CALENDAR_DATE',
        calendarType,
        message: res.message,
      });
    }
    return;
  }
  if (!isValidSolarDate(day, month, year ?? 2026)) {
    throw new BadRequestException({
      errorCode: 'INVALID_CALENDAR_DATE',
      calendarType,
      message: `Ngày ${day}/${month} Dương lịch không tồn tại (tháng 2 tối đa 28/29 ngày, các tháng khác 30/31 ngày).`,
    });
  }
}
