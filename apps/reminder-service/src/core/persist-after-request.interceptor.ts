import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { from, Observable } from 'rxjs';
import { concatMap, map } from 'rxjs/operators';
import { errorMessage } from '../common/utils/type-guards.util';
import { ReminderPersistence } from '../database/reminder-persistence';

/**
 * Sau mỗi request thành công: ghi phần dữ liệu thay đổi xuống reminder_db trước khi trả response.
 * Nhờ vậy client nhận 2xx nghĩa là dữ liệu đã được lưu (khi DB khỏe). DB lỗi → chỉ log, không làm hỏng request.
 */
@Injectable()
export class PersistAfterRequestInterceptor implements NestInterceptor {
  private readonly logger = new Logger(PersistAfterRequestInterceptor.name);

  constructor(private readonly persistence: ReminderPersistence) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context
      .switchToHttp()
      .getRequest<{ method?: string; url?: string }>();
    const reason = `${request.method ?? 'HTTP'} ${request.url ?? ''}`.trim();

    return next.handle().pipe(
      concatMap((body: unknown) =>
        from(
          this.persistence.flush(reason).catch((error: unknown) => {
            this.logger.error(
              `Flush sau request thất bại: ${errorMessage(error)}`,
            );
          }),
        ).pipe(map(() => body)),
      ),
    );
  }
}
