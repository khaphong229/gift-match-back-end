import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { BypassResponseTransform, ResponseMessage } from '@app/common';
import { CatalogAdminGuard } from '../../common/catalog-admin.guard';
import {
  parseClientIp,
  parseGatewayUserId,
  parseUserAgent,
} from '../../common/utils/catalog-validation.util';
import {
  CandidateProductsDto,
  CreateProductDto,
  ImportProductsCsvDto,
  ListProductsQueryDto,
  RecordAffiliateClickDto,
} from './dto/products.dto';
import { ProductsService } from './products.service';

@ApiTags('Catalog & Discovery (M03 & M07)')
@Controller({ version: '1' })
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get('products')
  @ResponseMessage('Lấy danh sách sản phẩm thành công')
  @ApiOperation({
    summary:
      'Danh sách và lọc sản phẩm theo khoảng giá, tag, ý nghĩa, sàn và thứ tự sắp xếp',
  })
  listProducts(@Query() query: ListProductsQueryDto) {
    return this.productsService.listProducts(query);
  }

  @Get('products/:id')
  @ResponseMessage('Lấy chi tiết sản phẩm thành công')
  @ApiOperation({
    summary: 'Xem chi tiết sản phẩm và thông điệp ý nghĩa món quà',
  })
  getProduct(@Param('id', ParseIntPipe) id: number) {
    return this.productsService.getProductById(id);
  }

  @Post('products')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.CREATED)
  @ResponseMessage('Tạo sản phẩm mới thành công')
  @ApiOperation({
    summary: 'Tạo sản phẩm mới trong Catalog',
  })
  createProduct(@Body() dto: CreateProductDto) {
    return this.productsService.createProduct(dto);
  }

  @Post('products/import-csv')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.CREATED)
  @ResponseMessage('Import sản phẩm từ CSV thành công')
  @ApiOperation({
    summary: 'Import sản phẩm hàng loạt từ CSV (đường dẫn tương thích)',
  })
  importProductsCsvCompat(@Body() dto: ImportProductsCsvDto) {
    return this.productsService.importProductsFromCsv(dto);
  }

  @Post('products/:id/affiliate-click')
  @HttpCode(HttpStatus.OK)
  @ResponseMessage('Ghi nhận lượt click Affiliate thành công')
  @ApiOperation({
    summary:
      'Ghi nhận lượt click mở đường dẫn mua hàng Affiliate và trả về URL đích',
  })
  recordAffiliateClick(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RecordAffiliateClickDto,
    @Headers('x-user-id') gatewayUserId?: string | string[],
    @Headers('x-forwarded-for') forwardedFor?: string | string[],
    @Headers('user-agent') userAgent?: string | string[],
    @Req() req?: Request,
  ) {
    return this.productsService.recordAffiliateClick(id, dto ?? {}, {
      userId: parseGatewayUserId(gatewayUserId),
      ipAddress: parseClientIp(forwardedFor, req?.ip),
      userAgent: parseUserAgent(userAgent),
    });
  }

  @Post('internal/products/candidates')
  @BypassResponseTransform()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'API nội bộ cung cấp danh sách ứng viên sản phẩm cho Matching Service và Reminder Service',
  })
  getCandidateProducts(@Body() body: CandidateProductsDto) {
    return this.productsService.getCandidateProducts(body);
  }
}
