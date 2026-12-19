import {
  Controller,
  Delete,
  ForbiddenException,
  Headers,
  Param,
  ParseIntPipe,
} from '@nestjs/common';
import { ReminderStore } from '../../core/reminder-store.service';

const ALLOWED_CALLERS = new Set(['user-service']);

/** Route nội bộ: chỉ user-service được gọi để xóa lịch/log của recipient đã xóa mềm. */
@Controller({ path: 'internal/events', version: '1' })
export class InternalEventsController {
  constructor(private readonly store: ReminderStore) {}

  @Delete('recipients/:recipientId')
  removeRecipientData(
    @Param('recipientId', ParseIntPipe) recipientId: number,
    @Headers('x-internal-service-name') serviceName?: string,
    @Headers('x-internal-service-token') serviceToken?: string,
  ) {
    const expectedToken = process.env.INTERNAL_SERVICE_TOKEN;
    const isTokenValid = !expectedToken || serviceToken === expectedToken;
    if (!serviceName || !ALLOWED_CALLERS.has(serviceName) || !isTokenValid) {
      throw new ForbiddenException({
        errorCode: 'INTERNAL_SERVICE_ONLY',
        message: 'Endpoint chỉ dành cho service nội bộ được cấp quyền.',
      });
    }

    return {
      deleted: true,
      recipientId,
      ...this.store.removeRecipientData(recipientId),
    };
  }
}
