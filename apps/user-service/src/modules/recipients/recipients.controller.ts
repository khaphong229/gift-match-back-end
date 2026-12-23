import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Request,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ResponseMessage } from '@app/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { RequestWithUser } from '../../utils/types/request-with-user.type';
import type { JwtPayloadType } from '../auth/strategies/types/jwt-payload.type';
import { CreateRecipientDto, MAX_INT4 } from './dto/create-recipient.dto';
import {
  CreateRecipientResponseDto,
  DeleteRecipientResponseDto,
  RecipientResponseDto,
} from './dto/recipient-response.dto';
import { UpdateRecipientDto } from './dto/update-recipient.dto';
import { RecipientsService } from './recipients.service';

type AuthenticatedRequest = RequestWithUser<JwtPayloadType>;

function parseRecipientId(raw: string): number {
  const value = Number(raw);
  if (
    raw.trim() === '' ||
    !Number.isInteger(value) ||
    value <= 0 ||
    value > MAX_INT4
  ) {
    throw new BadRequestException({
      errorCode: 'INVALID_RECIPIENT_ID',
      message: 'Mã hồ sơ người nhận phải là số nguyên dương.',
    });
  }
  return value;
}

/**
 * Mọi endpoint đều yêu cầu Bearer JWT. Chủ sở hữu hồ sơ luôn là `id` trong token
 * (do user-service tự xác thực), client không thể chọn `userId` qua query hay body.
 */
@ApiTags('Recipients (M02)')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Thiếu hoặc sai Bearer JWT' })
@UseGuards(AuthGuard('jwt'))
@Controller({ path: 'recipients', version: '1' })
export class RecipientsController {
  constructor(private readonly recipientsService: RecipientsService) {}

  @Get()
  @ResponseMessage('Lấy danh sách hồ sơ người nhận thành công')
  @ApiOperation({
    summary:
      'M02: Danh sách hồ sơ người nhận quà của người dùng đang đăng nhập',
  })
  @ApiOkResponse({ type: [RecipientResponseDto] })
  listRecipients(
    @Request() request: AuthenticatedRequest,
  ): Promise<RecipientResponseDto[]> {
    return this.recipientsService.listByUser(request.user.id);
  }

  @Get(':id')
  @ResponseMessage('Lấy chi tiết hồ sơ người nhận thành công')
  @ApiOperation({
    summary:
      'M02: Xem chi tiết một hồ sơ người nhận thuộc người dùng đang đăng nhập',
  })
  @ApiOkResponse({ type: RecipientResponseDto })
  @ApiBadRequestResponse({ description: 'INVALID_RECIPIENT_ID' })
  @ApiNotFoundResponse({ description: 'RECIPIENT_NOT_FOUND' })
  getRecipient(
    @Request() request: AuthenticatedRequest,
    @Param('id') id: string,
  ): Promise<RecipientResponseDto> {
    return this.recipientsService.findOne(
      request.user.id,
      parseRecipientId(id),
    );
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ResponseMessage('Tạo hồ sơ người nhận thành công')
  @ApiOperation({
    summary:
      'M02: Tạo hồ sơ người nhận quà (FREE không giới hạn, PLUS và PRO áp dụng hạn mức của tài khoản)',
  })
  @ApiCreatedResponse({ type: CreateRecipientResponseDto })
  @ApiBadRequestResponse({
    description: 'INVALID_BUDGET_RANGE hoặc CONFLICTING_RECIPIENT_TAGS',
  })
  @ApiForbiddenResponse({
    description: 'FORBIDDEN_FREE_PLAN_LIMIT khi gói PLUS hoặc PRO hết hạn mức',
  })
  @ApiNotFoundResponse({ description: 'USER_NOT_FOUND' })
  createRecipient(
    @Request() request: AuthenticatedRequest,
    @Body() dto: CreateRecipientDto,
  ): Promise<CreateRecipientResponseDto> {
    return this.recipientsService.create(request.user.id, dto);
  }

  @Put(':id')
  @ResponseMessage('Cập nhật hồ sơ người nhận thành công')
  @ApiOperation({
    summary:
      'M02: Cập nhật hồ sơ người nhận quà (cập nhật một phần, tự tính lại độ hoàn thiện)',
  })
  @ApiOkResponse({ type: RecipientResponseDto })
  @ApiBadRequestResponse({
    description:
      'INVALID_RECIPIENT_ID, INVALID_BUDGET_RANGE hoặc CONFLICTING_RECIPIENT_TAGS',
  })
  @ApiNotFoundResponse({ description: 'RECIPIENT_NOT_FOUND' })
  updateRecipient(
    @Request() request: AuthenticatedRequest,
    @Param('id') id: string,
    @Body() dto: UpdateRecipientDto,
  ): Promise<RecipientResponseDto> {
    return this.recipientsService.update(
      request.user.id,
      parseRecipientId(id),
      dto,
    );
  }

  @Delete(':id')
  @ResponseMessage('Xóa hồ sơ người nhận thành công')
  @ApiOperation({ summary: 'M02: Xóa mềm hồ sơ người nhận quà' })
  @ApiOkResponse({ type: DeleteRecipientResponseDto })
  @ApiBadRequestResponse({ description: 'INVALID_RECIPIENT_ID' })
  @ApiNotFoundResponse({ description: 'RECIPIENT_NOT_FOUND' })
  deleteRecipient(
    @Request() request: AuthenticatedRequest,
    @Param('id') id: string,
  ): Promise<DeleteRecipientResponseDto> {
    return this.recipientsService.remove(request.user.id, parseRecipientId(id));
  }
}
