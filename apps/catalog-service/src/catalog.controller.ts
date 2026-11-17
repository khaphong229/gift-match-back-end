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
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { CatalogService, isValidPgInt4Id } from './catalog.service';
import {
  CandidateProductsDto,
  CreateProductDto,
  ListProductsQueryDto,
  RecordAffiliateClickDto,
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
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'M03: Thêm sản phẩm mới (Quy tắc nghiệp vụ 4xx: Chống trùng SKU 409 & kiểm tra giá > 0 422)',
  })
  createProduct(@Body() dto: CreateProductDto) {
    return this.catalogService.createProduct(dto);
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
      'M07: Trang chủ Daily Discovery (Featured Deals, Trending, Today Meaning, Price Collection)',
  })
  getDiscoveryHome() {
    return this.catalogService.getDiscoveryHome();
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
