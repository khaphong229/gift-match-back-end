import {
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { UsersService } from './users.service';

/** Các service nội bộ được phép đọc danh bạ người dùng để gửi thông báo */
const ALLOWED_CALLERS = ['reminder-service'];

export class QueryNotificationTargetsDto {
  @ApiPropertyOptional({ example: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ example: 500, default: 500, maximum: 1000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  limit?: number = 500;
}

@ApiTags('Users (Internal)')
@Controller({ path: 'internal/users', version: '1' })
export class InternalUsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('notification-targets')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'API nội bộ cho SVC-4 (Reminder): danh sách id + email người dùng theo trang để gửi thông báo hàng loạt (nhắc điểm danh, ngày lễ cả nước)',
  })
  findNotificationTargets(
    @Query() query: QueryNotificationTargetsDto,
    @Headers('x-internal-service-name') serviceName?: string,
    @Headers('x-internal-service-token') serviceToken?: string,
  ) {
    // api-gateway không chuyển tiếp x-internal-service-* từ bên ngoài → chỉ service nội bộ gửi được
    const expectedToken = process.env.INTERNAL_SERVICE_TOKEN;
    const isAllowedCaller =
      serviceName !== undefined && ALLOWED_CALLERS.includes(serviceName);
    const isTokenValid = !expectedToken || serviceToken === expectedToken;
    if (!isAllowedCaller || !isTokenValid) {
      throw new ForbiddenException({
        errorCode: 'INTERNAL_SERVICE_ONLY',
        message: 'Endpoint chỉ dành cho service nội bộ được cấp quyền.',
      });
    }
    return this.usersService.findNotificationTargets(
      query.page ?? 1,
      query.limit ?? 500,
    );
  }
}
