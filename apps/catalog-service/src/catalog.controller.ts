import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { CatalogService, isValidPgInt4Id } from './catalog.service';
import { CatalogAdminGuard } from './common/catalog-admin.guard';
import {
  AdminListProductsQueryDto,
  CandidateProductsDto,
  CreateDiscoveryCollectionDto,
  CreateGiftMeaningDto,
  CreateProductDto,
  CreateTagDto,
  ImportProductsCsvDto,
  ListProductsQueryDto,
  RecordAffiliateClickDto,
  UpdateDiscoveryCollectionDto,
  UpdateGiftMeaningDto,
  UpdateProductDto,
  UpdateProductStatusDto,
  UpdateTagDto,
} from './dto/catalog.dto';

export { CreateProductDto };
export type { CatalogProductItem } from './dto/catalog.dto';

function parseGatewayUserId(headerValue?: string | string[]): number | null {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const parsed = Number(trimmed);
  return isValidPgInt4Id(parsed) ? parsed : null;
}

function parseClientIp(
  forwardedFor: string | string[] | undefined,
  fallbackIp: string | undefined,
): string | null {
  const rawForwarded = Array.isArray(forwardedFor)
    ? forwardedFor[0]
    : forwardedFor;
  const candidate = rawForwarded?.split(',')[0]?.trim() || fallbackIp?.trim();
  return candidate ? candidate.slice(0, 45) : null;
}

function parseUserAgent(headerValue?: string | string[]): string | null {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  const trimmed = raw?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

@Controller()
export class CatalogHealthController {
  @Get('health')
  @ApiTags('Health')
  @ApiOperation({
    summary: 'Healthcheck chuẩn cho SVC-2 (Catalog & Discovery Service)',
  })
  health() {
    return {
      status: 'ok',
      service: 'catalog-service (SVC-2)',
      owner: 'Phong',
      database: process.env.CATALOG_DATABASE_NAME ?? 'catalog_db',
      timestamp: new Date().toISOString(),
    };
  }
}

@ApiTags('Catalog & Discovery (M03 & M07)')
@Controller({ version: '1' })
export class CatalogController {
  constructor(private readonly catalogService: CatalogService) {}

  @Get('products')
  @ApiOperation({
    summary:
      'M03: Danh sách & lọc sản phẩm trong Catalog theo giá, tag, ý nghĩa, sàn và sắp xếp',
  })
  listProducts(@Query() query: ListProductsQueryDto) {
    return this.catalogService.listProducts(query);
  }

  @Get('products/tags')
  @ApiOperation({
    summary: 'M03: Danh sách Tag đang hoạt động để lọc sản phẩm',
  })
  listTags() {
    return this.catalogService.listTags();
  }

  @Get('products/meanings')
  @ApiOperation({
    summary: 'M03: Danh sách Ý nghĩa món quà đang hoạt động',
  })
  listMeanings() {
    return this.catalogService.listMeanings();
  }

  @Get('products/:id')
  @ApiOperation({
    summary:
      'M03: Xem chi tiết sản phẩm & Ý nghĩa món quà (hỗ trợ cả ACTIVE và OUT_OF_STOCK)',
  })
  getProduct(@Param('id', ParseIntPipe) id: number) {
    return this.catalogService.getProductById(id);
  }

  @Post('products')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'M03: Thêm sản phẩm mới (Quy tắc nghiệp vụ 4xx: Chống trùng SKU 409 & kiểm tra giá > 0 422)',
  })
  createProduct(@Body() dto: CreateProductDto) {
    return this.catalogService.createProduct(dto);
  }

  @Post('products/import-csv')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'M03: Import sản phẩm hàng loạt từ CSV trong Transaction (tương thích ngược, đã bảo vệ Admin Guard)',
  })
  importProductsCsvCompat(@Body() dto: ImportProductsCsvDto) {
    return this.catalogService.importProductsFromCsv(dto);
  }

  // ==================== ADMIN M03: PRODUCTS, CSV IMPORT, TAGS, MEANINGS ====================

  @Get('admin/products')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'ADM/M03: Danh sách toàn bộ sản phẩm cho Admin (bao gồm ACTIVE, HIDDEN, OUT_OF_STOCK)',
  })
  listAdminProducts(@Query() query: AdminListProductsQueryDto) {
    return this.catalogService.listAdminProducts(query);
  }

  @Post('admin/products')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'ADM/M03: Tạo sản phẩm mới trong Transaction (Admin)',
  })
  adminCreateProduct(@Body() dto: CreateProductDto) {
    return this.catalogService.createProduct(dto);
  }

  @Post('admin/products/import-csv')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'ADM/M03: Import sản phẩm hàng loạt từ CSV (tối đa 200 dòng, hỗ trợ dryRun)',
  })
  adminImportProductsCsv(@Body() dto: ImportProductsCsvDto) {
    return this.catalogService.importProductsFromCsv(dto);
  }

  @Patch('admin/products/:id')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'ADM/M03: Cập nhật thông tin sản phẩm, tag và ý nghĩa món quà',
  })
  adminUpdateProduct(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateProductDto,
  ) {
    return this.catalogService.updateProduct(id, dto);
  }

  @Patch('admin/products/:id/status')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'ADM/M03: Đổi nhanh trạng thái sản phẩm (ACTIVE | HIDDEN | OUT_OF_STOCK)',
  })
  adminUpdateProductStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateProductStatusDto,
  ) {
    return this.catalogService.updateProductStatus(id, dto.status);
  }

  @Delete('admin/products/:id')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'ADM/M03: Xóa mềm sản phẩm (deleted_at = now(), status = HIDDEN)',
  })
  adminDeleteProduct(@Param('id', ParseIntPipe) id: number) {
    return this.catalogService.softDeleteProduct(id);
  }

  @Get('admin/tags')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'ADM/M03: Danh sách toàn bộ Tag (Admin)' })
  adminListTags() {
    return this.catalogService.listAdminTags();
  }

  @Post('admin/tags')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'ADM/M03: Tạo Tag mới' })
  adminCreateTag(@Body() dto: CreateTagDto) {
    return this.catalogService.createTag(dto);
  }

  @Patch('admin/tags/:id')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'ADM/M03: Cập nhật Tag' })
  adminUpdateTag(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateTagDto,
  ) {
    return this.catalogService.updateTag(id, dto);
  }

  @Delete('admin/tags/:id')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'ADM/M03: Xóa Tag' })
  adminDeleteTag(@Param('id', ParseIntPipe) id: number) {
    return this.catalogService.deleteTag(id);
  }

  @Get('admin/meanings')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'ADM/M03: Danh sách toàn bộ Ý nghĩa món quà (Admin)',
  })
  adminListMeanings() {
    return this.catalogService.listAdminMeanings();
  }

  @Post('admin/meanings')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'ADM/M03: Tạo Ý nghĩa món quà mới' })
  adminCreateMeaning(@Body() dto: CreateGiftMeaningDto) {
    return this.catalogService.createMeaning(dto);
  }

  @Patch('admin/meanings/:id')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'ADM/M03: Cập nhật Ý nghĩa món quà' })
  adminUpdateMeaning(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateGiftMeaningDto,
  ) {
    return this.catalogService.updateMeaning(id, dto);
  }

  @Delete('admin/meanings/:id')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'ADM/M03: Xóa Ý nghĩa món quà' })
  adminDeleteMeaning(@Param('id', ParseIntPipe) id: number) {
    return this.catalogService.deleteMeaning(id);
  }

  @Post('products/:id/affiliate-click')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M03: Ghi nhận lượt click mở link mua hàng Affiliate & trả URL chuyển hướng',
  })
  recordAffiliateClick(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RecordAffiliateClickDto,
    @Headers('x-user-id') gatewayUserId?: string | string[],
    @Headers('x-forwarded-for') forwardedFor?: string | string[],
    @Headers('user-agent') userAgent?: string | string[],
    @Req() req?: Request,
  ) {
    return this.catalogService.recordAffiliateClick(id, dto ?? {}, {
      userId: parseGatewayUserId(gatewayUserId),
      ipAddress: parseClientIp(forwardedFor, req?.ip),
      userAgent: parseUserAgent(userAgent),
    });
  }

  @Get('discovery/home')
  @ApiOperation({
    summary:
      'M07: Trang chủ Daily Discovery (Today Meaning, Featured Deals, Daily Gift Ideas, Trending, Collections)',
  })
  getDiscoveryHome() {
    return this.catalogService.getDiscoveryHome();
  }

  // ==================== ADMIN M07 & ADM04: DISCOVERY COLLECTIONS & AFFILIATE STATS ====================

  @Get('admin/discovery/collections')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'ADM/M07: Danh sách toàn bộ Collection trang chủ (Admin)',
  })
  adminListDiscoveryCollections() {
    return this.catalogService.listAdminDiscoveryCollections();
  }

  @Post('admin/discovery/collections')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'ADM/M07: Tạo mới Discovery Collection kèm danh sách sản phẩm trong Transaction',
  })
  adminCreateDiscoveryCollection(@Body() dto: CreateDiscoveryCollectionDto) {
    return this.catalogService.createDiscoveryCollection(dto);
  }

  @Patch('admin/discovery/collections/:id')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'ADM/M07: Cập nhật Discovery Collection, thứ tự hiển thị và danh sách sản phẩm',
  })
  adminUpdateDiscoveryCollection(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateDiscoveryCollectionDto,
  ) {
    return this.catalogService.updateDiscoveryCollection(id, dto);
  }

  @Delete('admin/discovery/collections/:id')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'ADM/M07: Xóa Discovery Collection' })
  adminDeleteDiscoveryCollection(@Param('id', ParseIntPipe) id: number) {
    return this.catalogService.deleteDiscoveryCollection(id);
  }

  @Get('admin/catalog/affiliate-stats')
  @UseGuards(CatalogAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'ADM04: Thống kê Affiliate toàn Catalog (tổng click, 7 ngày gần nhất, theo sàn, màn hình nguồn & top trending)',
  })
  adminGetAffiliateStats() {
    return this.catalogService.getAffiliateStats();
  }

  @Post('internal/products/candidates')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'API nội bộ cho SVC-3 (Matching) & SVC-4 (Reminder) truy vấn ứng viên sản phẩm (Hỗ trợ giả lập lỗi/delay để test Yêu cầu #8)',
  })
  getCandidateProducts(@Body() body: CandidateProductsDto) {
    return this.catalogService.getCandidateProducts(body);
  }
}
