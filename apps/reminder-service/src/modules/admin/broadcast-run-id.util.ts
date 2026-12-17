import { BadRequestException } from '@nestjs/common';
import type { NotificationRecord } from '../../common/types/reminder.types';

/**
 * Mã đợt gửi hàng loạt:
 * - `DAILY_CHECKIN:2026-11-29`
 * - `NATIONAL_HOLIDAY:GIANG_SINH:2026-12-25`
 * - `ADMIN_CUSTOM:<broadcastId>`
 */
export function buildBroadcastRunId(log: NotificationRecord): string | null {
  if (log.campaign === 'ADMIN_CUSTOM') {
    return log.broadcastId ? `ADMIN_CUSTOM:${log.broadcastId}` : null;
  }
  if (!log.campaign || !log.occurrenceDate) return null;
  return log.campaign === 'NATIONAL_HOLIDAY'
    ? `NATIONAL_HOLIDAY:${log.holidayKey ?? ''}:${log.occurrenceDate}`
    : `DAILY_CHECKIN:${log.occurrenceDate}`;
}

export type ParsedBroadcastRunId =
  | {
      campaign: 'ADMIN_CUSTOM';
      holidayKey: null;
      occurrenceDate: null;
      broadcastId: string;
    }
  | {
      campaign: 'DAILY_CHECKIN';
      holidayKey: null;
      occurrenceDate: string;
      broadcastId: null;
    }
  | {
      campaign: 'NATIONAL_HOLIDAY';
      holidayKey: string;
      occurrenceDate: string;
      broadcastId: null;
    };

/** Rule 4xx: mã đợt gửi sai định dạng → 400 INVALID_BROADCAST_RUN_ID */
export function parseBroadcastRunId(runId: string): ParsedBroadcastRunId {
  const parts = runId.split(':');
  if (parts[0] === 'ADMIN_CUSTOM' && parts.length === 2) {
    return {
      campaign: 'ADMIN_CUSTOM',
      holidayKey: null,
      occurrenceDate: null,
      broadcastId: parts[1],
    };
  }
  if (parts[0] === 'DAILY_CHECKIN' && parts.length === 2) {
    return {
      campaign: 'DAILY_CHECKIN',
      holidayKey: null,
      occurrenceDate: parts[1],
      broadcastId: null,
    };
  }
  if (parts[0] === 'NATIONAL_HOLIDAY' && parts.length === 3) {
    return {
      campaign: 'NATIONAL_HOLIDAY',
      holidayKey: parts[1],
      occurrenceDate: parts[2],
      broadcastId: null,
    };
  }
  throw new BadRequestException({
    errorCode: 'INVALID_BROADCAST_RUN_ID',
    message: `Mã đợt gửi "${runId}" không hợp lệ.`,
  });
}

/** Log đã gửi (không PENDING) thuộc 1 đợt */
export function filterRunLogs(
  logs: NotificationRecord[],
  runId: string,
): NotificationRecord[] {
  return logs.filter(
    (l) => l.sendStatus !== 'PENDING' && buildBroadcastRunId(l) === runId,
  );
}

/** Thời điểm "đại diện" của log để sắp xếp: PENDING theo giờ hẹn, còn lại theo giờ gửi */
export function getLogReferenceTime(log: NotificationRecord): string {
  if (log.sendStatus === 'PENDING') return log.scheduledAt ?? log.createdAt;
  return log.sentAt ?? log.scheduledAt ?? log.createdAt;
}
