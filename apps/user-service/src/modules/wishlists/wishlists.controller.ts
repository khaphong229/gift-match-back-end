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
  AddWishlistItemDto,
  EnableWishlistShareDto,
} from './dto/wishlist-request.dto';
import {
  DeleteWishlistItemResponseDto,
  MyWishlistResponseDto,
  PublicWishlistResponseDto,
  WishlistItemResponseDto,
  WishlistShareStatusDto,
} from './dto/wishlist-response.dto';
import { WishlistsService } from './wishlists.service';

type AuthenticatedRequest = RequestWithUser<JwtPayloadType>;

function parseProductId(raw: string): number {
  const value = Number(raw);
  if (
    raw.trim() === '' ||
    !Number.isInteger(value) ||
    value <= 0 ||
    value > MAX_INT4
  ) {
    throw new BadRequestException({
      errorCode: 'INVALID_PRODUCT_ID',
      message: 'Mã sản phẩm phải là số nguyên dương.',
    });
  }
  return value;
}

/**
 * Wishlist là danh sách những món chính người dùng muốn được tặng (FR-13/14/15).
 * Chủ wishlist luôn là `id` trong JWT, client không chọn được `userId`.
 * Riêng `GET /wishlists/public/:token` mở công khai cho khách xem link chia sẻ.
 */
@ApiTags('Wishlists (M08)')
@Controller({ path: 'wishlists', version: '1' })
export class WishlistsController {
  constructor(private readonly wishlistsService: WishlistsService) {}

  @Get('me')
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Thiếu hoặc sai Bearer JWT' })
  @ResponseMessage('Lấy wishlist thành công')
  @ApiOperation({
    summary:
      'FR-13: Xem wishlist của tôi (giá mới nhất từ catalog, catalog tắt thì dùng giá đã lưu) kèm trạng thái chia sẻ',
  })
  @ApiOkResponse({ type: MyWishlistResponseDto })
  getMyWishlist(
    @Request() request: AuthenticatedRequest,
  ): Promise<MyWishlistResponseDto> {
    return this.wishlistsService.getMyWishlist(request.user.id);
  }

  @Get()
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Thiếu hoặc sai Bearer JWT' })
  @ResponseMessage('Lấy wishlist thành công')
  @ApiOperation({
    summary:
      'Tương thích client cũ: giống GET /wishlists/me, tham số userId (nếu có) bị bỏ qua',
    deprecated: true,
  })
  @ApiOkResponse({ type: MyWishlistResponseDto })
  getMyWishlistLegacy(
    @Request() request: AuthenticatedRequest,
  ): Promise<MyWishlistResponseDto> {
    return this.wishlistsService.getMyWishlist(request.user.id);
  }

  @Post('items')
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Thiếu hoặc sai Bearer JWT' })
  @HttpCode(HttpStatus.CREATED)
  @ResponseMessage('Đã thêm sản phẩm vào wishlist')
  @ApiOperation({
    summary:
      'FR-13: Thêm sản phẩm vào wishlist (mỗi sản phẩm chỉ 1 lần, chụp lại tên/ảnh/giá từ catalog)',
  })
  @ApiCreatedResponse({ type: WishlistItemResponseDto })
  @ApiNotFoundResponse({ description: 'PRODUCT_NOT_FOUND' })
  @ApiConflictResponse({ description: 'WISHLIST_ITEM_ALREADY_EXISTS' })
  addItem(
    @Request() request: AuthenticatedRequest,
    @Body() dto: AddWishlistItemDto,
  ): Promise<WishlistItemResponseDto> {
    return this.wishlistsService.addItem(request.user.id, dto.productId);
  }

  @Post()
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Thiếu hoặc sai Bearer JWT' })
  @HttpCode(HttpStatus.CREATED)
  @ResponseMessage('Đã thêm sản phẩm vào wishlist')
  @ApiOperation({
    summary:
      'Tương thích client cũ: giống POST /wishlists/items, userId và recipientId trong body bị bỏ qua',
    deprecated: true,
  })
  @ApiCreatedResponse({ type: WishlistItemResponseDto })
  @ApiNotFoundResponse({ description: 'PRODUCT_NOT_FOUND' })
  @ApiConflictResponse({ description: 'WISHLIST_ITEM_ALREADY_EXISTS' })
  addItemLegacy(
    @Request() request: AuthenticatedRequest,
    @Body() dto: AddWishlistItemDto,
  ): Promise<WishlistItemResponseDto> {
    return this.wishlistsService.addItem(request.user.id, dto.productId);
  }

  @Delete('items/:productId')
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Thiếu hoặc sai Bearer JWT' })
  @ResponseMessage('Đã xóa sản phẩm khỏi wishlist')
  @ApiOperation({ summary: 'FR-13: Xóa sản phẩm khỏi wishlist' })
  @ApiOkResponse({ type: DeleteWishlistItemResponseDto })
  @ApiBadRequestResponse({ description: 'INVALID_PRODUCT_ID' })
  @ApiNotFoundResponse({ description: 'WISHLIST_ITEM_NOT_FOUND' })
  removeItem(
    @Request() request: AuthenticatedRequest,
    @Param('productId') productId: string,
  ): Promise<DeleteWishlistItemResponseDto> {
    return this.wishlistsService.removeItem(
      request.user.id,
      parseProductId(productId),
    );
  }

  @Get('share')
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Thiếu hoặc sai Bearer JWT' })
  @ResponseMessage('Lấy trạng thái chia sẻ wishlist thành công')
  @ApiOperation({ summary: 'FR-14: Xem trạng thái chia sẻ wishlist' })
  @ApiOkResponse({ type: WishlistShareStatusDto })
  getShareStatus(
    @Request() request: AuthenticatedRequest,
  ): Promise<WishlistShareStatusDto> {
    return this.wishlistsService.getShareStatus(request.user.id);
  }

  @Post('share')
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Thiếu hoặc sai Bearer JWT' })
  @HttpCode(HttpStatus.OK)
  @ResponseMessage('Đã bật chia sẻ wishlist')
  @ApiOperation({
    summary:
      'FR-14: Bật chia sẻ wishlist, sinh link /w/{token} mới (link cũ hết hiệu lực, lượt xem đặt lại 0)',
  })
  @ApiOkResponse({ type: WishlistShareStatusDto })
  enableShare(
    @Request() request: AuthenticatedRequest,
    @Body() dto: EnableWishlistShareDto,
  ): Promise<WishlistShareStatusDto> {
    return this.wishlistsService.enableShare(request.user.id, dto);
  }

  @Delete('share')
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @ApiUnauthorizedResponse({ description: 'Thiếu hoặc sai Bearer JWT' })
  @ResponseMessage('Đã tắt chia sẻ wishlist')
  @ApiOperation({
    summary: 'FR-14: Tắt chia sẻ wishlist, link công khai hết hiệu lực ngay',
  })
  @ApiOkResponse({ type: WishlistShareStatusDto })
  disableShare(
    @Request() request: AuthenticatedRequest,
  ): Promise<WishlistShareStatusDto> {
    return this.wishlistsService.disableShare(request.user.id);
  }

  @Get('public/:token')
  @ResponseMessage('Lấy wishlist công khai thành công')
  @ApiOperation({
    summary:
      'FR-15: Khách xem wishlist công khai qua link chia sẻ, không cần đăng nhập (BRL-05)',
  })
  @ApiOkResponse({ type: PublicWishlistResponseDto })
  @ApiNotFoundResponse({ description: 'WISHLIST_NOT_SHARED' })
  getPublicWishlist(
    @Param('token') token: string,
  ): Promise<PublicWishlistResponseDto> {
    return this.wishlistsService.getPublicWishlist(token);
  }
}
