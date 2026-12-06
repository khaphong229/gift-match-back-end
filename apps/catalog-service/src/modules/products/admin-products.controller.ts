import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ResponseMessage } from '@app/common';
import { CatalogAdminGuard } from '../../common/catalog-admin.guard';
import {
  AdminListProductsQueryDto,
  CreateProductDto,
  ImportProductsCsvDto,
  UpdateProductDto,
  UpdateProductStatusDto,
} from './dto/products.dto';
import { ProductsService } from './products.service';

@ApiTags('Catalog & Discovery (M03 & M07)')
@ApiBearerAuth()
@UseGuards(CatalogAdminGuard)
@Controller({ path: 'admin/products', version: '1' })
export class AdminProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  @ResponseMessage('Lấy danh sách sản phẩm quản trị thành công')
  @ApiOperation({
    summary:
      'Danh sách toàn bộ sản phẩm cho Admin (ACTIVE, HIDDEN, OUT_OF_STOCK)',
  })
  listAdminProducts(@Query() query: AdminListProductsQueryDto) {
    return this.productsService.listAdminProducts(query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ResponseMessage('Tạo sản phẩm mới thành công')
  @ApiOperation({
    summary: 'Tạo sản phẩm mới trong Transaction (Admin)',
  })
  createProduct(@Body() dto: CreateProductDto) {
    return this.productsService.createProduct(dto);
  }

  @Post('import-csv')
  @HttpCode(HttpStatus.CREATED)
  @ResponseMessage('Import sản phẩm từ CSV thành công')
  @ApiOperation({
    summary:
      'Import sản phẩm hàng loạt từ CSV (tối đa 200 dòng, hỗ trợ dryRun)',
  })
  importProductsCsv(@Body() dto: ImportProductsCsvDto) {
    return this.productsService.importProductsFromCsv(dto);
  }

  @Patch(':id')
  @ResponseMessage('Cập nhật sản phẩm thành công')
  @ApiOperation({
    summary: 'Cập nhật thông tin sản phẩm, tag và ý nghĩa món quà',
  })
  updateProduct(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateProductDto,
  ) {
    return this.productsService.updateProduct(id, dto);
  }

  @Patch(':id/status')
  @ResponseMessage('Cập nhật trạng thái sản phẩm thành công')
  @ApiOperation({
    summary: 'Đổi nhanh trạng thái hiển thị sản phẩm',
  })
  updateProductStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateProductStatusDto,
  ) {
    return this.productsService.updateProductStatus(id, dto.status);
  }

  @Delete(':id')
  @ResponseMessage('Đã ẩn và xóa mềm sản phẩm')
  @ApiOperation({
    summary: 'Xóa mềm sản phẩm và chuyển trạng thái sang HIDDEN',
  })
  deleteProduct(@Param('id', ParseIntPipe) id: number) {
    return this.productsService.softDeleteProduct(id);
  }
}
