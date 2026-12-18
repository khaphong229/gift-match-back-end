import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ResponseMessage } from '@app/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { RequestWithUser } from '../../utils/types/request-with-user.type';
import type { JwtPayloadType } from '../auth/strategies/types/jwt-payload.type';
import { MAX_INT4 } from '../recipients/dto/create-recipient.dto';
import {
  ListRecipientGiftsQueryDto,
  MarkRecipientGiftGiftedDto,
  RecipientGiftSavedStatusQueryDto,
  SaveRecipientGiftDto,
  UpdateRecipientGiftDto,
} from './dto/recipient-gift-request.dto';
import {
  DeleteRecipientGiftResponseDto,
  RecipientGiftResponseDto,
  RecipientGiftSavedStatusResponseDto,
} from './dto/recipient-gift-response.dto';
import { RecipientGiftsService } from './recipient-gifts.service';

type AuthenticatedRequest = RequestWithUser<JwtPayloadType>;

function parseId(raw: string, errorCode: string, label: string): number {
  const value = Number(raw);
  if (
    raw.trim() === '' ||
    !Number.isInteger(value) ||
    value <= 0 ||
    value > MAX_INT4
  ) {
    throw new BadRequestException({
      errorCode,
      message: `${label} phải là số nguyên dương.`,
    });
  }
  return value;
}

function parseRecipientId(raw: string): number {
  return parseId(raw, 'INVALID_RECIPIENT_ID', 'Mã hồ sơ người nhận');
}

function parseGiftId(raw: string): number {
  return parseId(raw, 'INVALID_RECIPIENT_GIFT_ID', 'Mã món quà');
}

/**
 * Quà theo người nhận (M02): món đã lưu để tặng (SAVED) và lịch sử đã tặng (GIFTED).
 * Chủ sở hữu luôn là `id` trong JWT; người nhận của tài khoản khác trả 404.
 */
@ApiTags('Recipient gifts (M02)')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Thiếu hoặc sai Bearer JWT' })
@UseGuards(AuthGuard('jwt'))
@Controller({ path: 'recipients', version: '1' })
export class RecipientGiftsController {
  constructor(private readonly recipientGiftsService: RecipientGiftsService) {}

  @Get('gifts/saved-status')
  @ResponseMessage('Lấy trạng thái lưu quà thành công')
  @ApiOperation({
    summary:
      'Sản phẩm đang được lưu cho người nhận nào và đã từng tặng ai (dùng cho nút "Lưu để tặng…")',
  })
  @ApiOkResponse({ type: RecipientGiftSavedStatusResponseDto })
  getSavedStatus(
    @Request() request: AuthenticatedRequest,
    @Query() query: RecipientGiftSavedStatusQueryDto,
  ): Promise<RecipientGiftSavedStatusResponseDto> {
    return this.recipientGiftsService.getSavedStatus(
      request.user.id,
      query.productId,
    );
  }

  @Get(':recipientId/gifts')
  @ResponseMessage('Lấy danh sách quà của người nhận thành công')
  @ApiOperation({
    summary:
      'Danh sách quà đã lưu và đã tặng của một người nhận (lọc theo trạng thái, năm tặng, dịp)',
  })
  @ApiOkResponse({ type: [RecipientGiftResponseDto] })
  @ApiBadRequestResponse({ description: 'INVALID_RECIPIENT_ID' })
  @ApiNotFoundResponse({ description: 'RECIPIENT_NOT_FOUND' })
  listGifts(
    @Request() request: AuthenticatedRequest,
    @Param('recipientId') recipientId: string,
    @Query() query: ListRecipientGiftsQueryDto,
  ): Promise<RecipientGiftResponseDto[]> {
    return this.recipientGiftsService.list(
      request.user.id,
      parseRecipientId(recipientId),
      query,
    );
  }

  @Post(':recipientId/gifts/saved')
  @HttpCode(HttpStatus.CREATED)
  @ResponseMessage('Đã lưu quà cho người nhận')
  @ApiOperation({
    summary:
      'Lưu sản phẩm để tặng người nhận (chụp lại tên/ảnh/giá từ catalog; mỗi sản phẩm chỉ lưu 1 lần mỗi người)',
  })
  @ApiCreatedResponse({ type: RecipientGiftResponseDto })
  @ApiBadRequestResponse({ description: 'INVALID_RECIPIENT_ID' })
  @ApiNotFoundResponse({
    description: 'RECIPIENT_NOT_FOUND hoặc PRODUCT_NOT_FOUND',
  })
  @ApiConflictResponse({ description: 'RECIPIENT_GIFT_ALREADY_SAVED' })
  saveGift(
    @Request() request: AuthenticatedRequest,
    @Param('recipientId') recipientId: string,
    @Body() dto: SaveRecipientGiftDto,
  ): Promise<RecipientGiftResponseDto> {
    return this.recipientGiftsService.save(
      request.user.id,
      parseRecipientId(recipientId),
      dto,
    );
  }

  @Patch(':recipientId/gifts/:giftId/mark-gifted')
  @ResponseMessage('Đã đánh dấu đã tặng')
  @ApiOperation({
    summary:
      'Chuyển món đã lưu sang đã tặng (một chiều); ngày tặng không được ở tương lai',
  })
  @ApiOkResponse({ type: RecipientGiftResponseDto })
  @ApiBadRequestResponse({
    description:
      'INVALID_RECIPIENT_ID, INVALID_RECIPIENT_GIFT_ID hoặc INVALID_GIFTED_DATE',
  })
  @ApiNotFoundResponse({
    description: 'RECIPIENT_NOT_FOUND hoặc RECIPIENT_GIFT_NOT_FOUND',
  })
  @ApiConflictResponse({ description: 'RECIPIENT_GIFT_ALREADY_GIFTED' })
  markGifted(
    @Request() request: AuthenticatedRequest,
    @Param('recipientId') recipientId: string,
    @Param('giftId') giftId: string,
    @Body() dto: MarkRecipientGiftGiftedDto,
  ): Promise<RecipientGiftResponseDto> {
    return this.recipientGiftsService.markGifted(
      request.user.id,
      parseRecipientId(recipientId),
      parseGiftId(giftId),
      dto,
    );
  }

  @Patch(':recipientId/gifts/:giftId')
  @ResponseMessage('Đã cập nhật món quà')
  @ApiOperation({
    summary:
      'Sửa giá, dịp, ghi chú (chuỗi rỗng để xóa); ngày tặng chỉ sửa được với món đã tặng',
  })
  @ApiOkResponse({ type: RecipientGiftResponseDto })
  @ApiBadRequestResponse({
    description:
      'INVALID_RECIPIENT_ID, INVALID_RECIPIENT_GIFT_ID, INVALID_GIFTED_DATE hoặc RECIPIENT_GIFT_NOT_GIFTED',
  })
  @ApiNotFoundResponse({
    description: 'RECIPIENT_NOT_FOUND hoặc RECIPIENT_GIFT_NOT_FOUND',
  })
  updateGift(
    @Request() request: AuthenticatedRequest,
    @Param('recipientId') recipientId: string,
    @Param('giftId') giftId: string,
    @Body() dto: UpdateRecipientGiftDto,
  ): Promise<RecipientGiftResponseDto> {
    return this.recipientGiftsService.update(
      request.user.id,
      parseRecipientId(recipientId),
      parseGiftId(giftId),
      dto,
    );
  }

  @Delete(':recipientId/gifts/:giftId')
  @ResponseMessage('Đã xóa món quà')
  @ApiOperation({
    summary:
      'Bỏ lưu món đã lưu, hoặc xóa món khỏi lịch sử đã tặng khi đánh dấu nhầm',
  })
  @ApiOkResponse({ type: DeleteRecipientGiftResponseDto })
  @ApiBadRequestResponse({
    description: 'INVALID_RECIPIENT_ID hoặc INVALID_RECIPIENT_GIFT_ID',
  })
  @ApiNotFoundResponse({
    description: 'RECIPIENT_NOT_FOUND hoặc RECIPIENT_GIFT_NOT_FOUND',
  })
  removeGift(
    @Request() request: AuthenticatedRequest,
    @Param('recipientId') recipientId: string,
    @Param('giftId') giftId: string,
  ): Promise<DeleteRecipientGiftResponseDto> {
    return this.recipientGiftsService.remove(
      request.user.id,
      parseRecipientId(recipientId),
      parseGiftId(giftId),
    );
  }
}
