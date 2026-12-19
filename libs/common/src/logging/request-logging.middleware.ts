import { Logger } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import {
  REQUEST_ID_HEADER,
  resolveRequestId,
  runWithRequestContext,
} from './request-context';

const QUIET_PATHS = new Set(['/health', '/favicon.ico']);

/**
 * Gắn mã theo dõi `x-request-id` cho mỗi request (nhận từ Gateway/Client hoặc tạo mới),
 * trả lại trong response header, và ghi 1 dòng access log khi request kết thúc.
 * ResilientHttpService tự chuyển tiếp mã này sang service kế tiếp → lần được toàn bộ chuỗi gọi.
 */
export function requestLoggingMiddleware(serviceName: string) {
  const logger = new Logger(`${serviceName}:HTTP`);
  return (req: Request, res: Response, next: NextFunction): void => {
    const requestId = resolveRequestId(req.headers[REQUEST_ID_HEADER]);
    req.headers[REQUEST_ID_HEADER] = requestId;
    res.setHeader(REQUEST_ID_HEADER, requestId);
    const startedAt = process.hrtime.bigint();

    res.on('finish', () => {
      const path = req.originalUrl.split('?')[0];
      if (QUIET_PATHS.has(path) && res.statusCode < 400) return;
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      const entry = {
        message: `${req.method} ${path} ${res.statusCode} ${durationMs.toFixed(1)}ms`,
        method: req.method,
        path,
        statusCode: res.statusCode,
        durationMs: Math.round(durationMs * 10) / 10,
      };
      runWithRequestContext({ requestId }, () => {
        if (res.statusCode >= 500) logger.error(entry);
        else if (res.statusCode >= 400) logger.warn(entry);
        else logger.log(entry);
      });
    });

    runWithRequestContext({ requestId }, () => next());
  };
}
