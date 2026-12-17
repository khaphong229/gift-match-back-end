import {
  Controller,
  ForbiddenException,
  Get,
  Headers,
  NotFoundException,
  Param,
  ParseIntPipe,
  HttpStatus,
  HttpCode,
} from '@nestjs/common';
import { RecipientsService } from './recipients.service';

const ALLOWED_CALLERS = new Set(['reminder-service']);

@Controller({ path: 'internal/recipients', version: '1' })
export class InternalRecipientsController {
  constructor(private readonly recipientsService: RecipientsService) {}

  @Get(':id')
  @HttpCode(HttpStatus.OK)
  async findRecipientForReminder(
    @Param('id', ParseIntPipe) id: number,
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

    const recipient = await this.recipientsService.findNameById(id);
    if (!recipient) {
      throw new NotFoundException({
        errorCode: 'RECIPIENT_NOT_FOUND',
        message: `Không tìm thấy hồ sơ người nhận #${id}`,
      });
    }
    return { id: recipient.id, name: recipient.name };
  }
}
