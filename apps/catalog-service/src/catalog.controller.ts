import { setTimeout as delay } from 'node:timers/promises';
import {
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Query,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import {
  IsArray,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
} from 'class-validator';

export class CreateProductDto {
  @ApiProperty({ example: 'GM-TEA-101' })
  @IsString()
  @IsNotEmpty()
  sku: string;

  @ApiProperty({
    example: 'Bộ quà Trà Thảo Mộc Đông Trùng Hạ Thảo Thượng Hạng',
  })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 650000 })
  @IsNumber()
  price: number;

  @ApiProperty({
    example: 'Chúc người nhận luôn bình an, khỏe mạnh và thư thái',
  })
  @IsString()
  @IsNotEmpty()
  customMeaningText: string;

  @ApiProperty({ example: 'https://shopee.vn/giftmatch-tea-101' })
  @IsString()
  @IsNotEmpty()
  affiliateUrl: string;

  @ApiProperty({
    example: ['tra-thao-moc', 'cham-soc-suc-khoe', 'mother', '46_60'],
    required: false,
  })
  @IsOptional()
  @IsArray()
  tagSlugs?: string[];
}

export interface CatalogProductItem {
  id: number;
  sku: string;
  name: string;
  price: number;
  originalPrice: number;
  thumbnailUrl: string;
  affiliateUrl: string;
  merchantSource: string;
  customMeaningText: string;
  tagSlugs: string[];
  meaningSlugs: string[];
  clickCount: number;
  status: 'ACTIVE' | 'HIDDEN' | 'OUT_OF_STOCK';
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
  private readonly products: CatalogProductItem[] = [
    {
      id: 101,
      sku: 'GM-TEA-101',
      name: 'Bộ quà Trà Thảo Mộc Đông Trùng Hạ Thảo Thượng Hạng',
      price: 650000,
      originalPrice: 820000,
      thumbnailUrl: 'https://images.unsplash.com/photo-1544787219-7f47ccb76574',
      affiliateUrl: 'https://shopee.vn/giftmatch-tea-101',
      merchantSource: 'SHOPEE',
      customMeaningText:
        'Gửi gắm lời chúc sức khỏe bền lâu và sự thư thái mỗi ngày cho người thân yêu.',
      tagSlugs: [
        'tra-thao-moc',
        'cham-soc-suc-khoe',
        'mother',
        'father',
        '46_60',
        'sinh-nhat',
      ],
      meaningSlugs: ['suc-khoe', 'biet-on', 'binh-an'],
      clickCount: 142,
      status: 'ACTIVE',
    },
    {
      id: 102,
      sku: 'GM-SILK-102',
      name: 'Khăn Lụa Tơ Tằm Bảo Lộc Thêu Tay Hoa Sen',
      price: 890000,
      originalPrice: 990000,
      thumbnailUrl:
        'https://images.unsplash.com/photo-1584917865442-de89df76afd3',
      affiliateUrl: 'https://shopee.vn/giftmatch-silk-102',
      merchantSource: 'SHOPEE',
      customMeaningText:
        'Biểu tượng của sự trân quý, thanh lịch và lòng biết ơn sâu sắc.',
      tagSlugs: ['khan-lua', 'thoi-trang', 'mother', 'teacher', '46_60'],
      meaningSlugs: ['biet-on', 'yeu-thuong'],
      clickCount: 98,
      status: 'ACTIVE',
    },
    {
      id: 103,
      sku: 'GM-CANDLE-103',
      name: 'Set Nến Thơm Tinh Dầu Thiên Nhiên & Hoa Khô Thư Giãn',
      price: 450000,
      originalPrice: 550000,
      thumbnailUrl:
        'https://images.unsplash.com/photo-1603006905003-be475563bc59',
      affiliateUrl: 'https://tiktok.com/@giftmatch/candle-103',
      merchantSource: 'TIKTOK',
      customMeaningText:
        'Thắp lên không gian ấm áp, lãng mạn và xua tan mệt mỏi sau giờ làm việc.',
      tagSlugs: ['nen-thom', 'my-pham', 'partner', 'friend', '18_25', '26_35'],
      meaningSlugs: ['yeu-thuong', 'binh-an'],
      clickCount: 215,
      status: 'ACTIVE',
    },
    {
      id: 104,
      sku: 'GM-PEN-104',
      name: 'Bút Ký Kim Loại Khắc Tên Kèm Hộp Gỗ Sang Trọng',
      price: 750000,
      originalPrice: 750000,
      thumbnailUrl:
        'https://images.unsplash.com/photo-1585336261026-6a966a2626b5',
      affiliateUrl: 'https://lazada.vn/giftmatch-pen-104',
      merchantSource: 'LAZADA',
      customMeaningText:
        'Chúc sự nghiệp hanh thông, thăng tiến và ghi dấu những quyết định thành công.',
      tagSlugs: ['but-ky', 'do-cong-so', 'boss', 'colleague', '26_35', '36_45'],
      meaningSlugs: ['thang-tien', 'biet-on'],
      clickCount: 76,
      status: 'ACTIVE',
    },
  ];

  @Get('products')
  @ApiOperation({
    summary: 'M03: Danh sách & lọc sản phẩm trong Catalog theo giá và tag',
  })
  listProducts(
    @Query('maxPrice') maxPrice?: string,
    @Query('tag') tag?: string,
  ) {
    return this.products.filter((p) => {
      if (p.status !== 'ACTIVE') return false;
      if (maxPrice && p.price > Number(maxPrice)) return false;
      if (tag && !p.tagSlugs.includes(tag)) return false;
      return true;
    });
  }

  @Get('products/:id')
  @ApiOperation({ summary: 'M03: Xem chi tiết sản phẩm & Ý nghĩa món quà' })
  getProduct(@Param('id') id: string) {
    const found = this.products.find((p) => p.id === Number(id));
    if (!found) {
      throw new NotFoundException({
        errorCode: 'PRODUCT_NOT_FOUND',
        message: `Không tìm thấy sản phẩm #${id}`,
      });
    }
    return found;
  }

  @Post('products')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'M03: Thêm sản phẩm mới (Quy tắc nghiệp vụ 4xx: Chống trùng SKU 409 & kiểm tra giá > 0 422)',
  })
  createProduct(@Body() dto: CreateProductDto) {
    if (dto.price <= 0) {
      throw new UnprocessableEntityException({
        errorCode: 'INVALID_PRODUCT_PRICE',
        message: 'Giá bán sản phẩm phải lớn hơn 0 VND.',
      });
    }

    const duplicateSku = this.products.find(
      (p) => p.sku.toLowerCase() === dto.sku.trim().toLowerCase(),
    );
    if (duplicateSku) {
      throw new ConflictException({
        errorCode: 'DUPLICATE_SKU',
        message: `Mã SKU '${dto.sku}' đã tồn tại trong Catalog (ID #${duplicateSku.id}).`,
      });
    }

    const created: CatalogProductItem = {
      id: 100 + this.products.length + 1,
      sku: dto.sku.trim().toUpperCase(),
      name: dto.name,
      price: dto.price,
      originalPrice: dto.price,
      thumbnailUrl: 'https://images.unsplash.com/photo-1549465220-1a8b9238cd48',
      affiliateUrl: dto.affiliateUrl,
      merchantSource: 'SHOPEE',
      customMeaningText: dto.customMeaningText,
      tagSlugs: dto.tagSlugs ?? [],
      meaningSlugs: ['yeu-thuong'],
      clickCount: 0,
      status: 'ACTIVE',
    };
    this.products.push(created);
    return created;
  }

  @Post('products/:id/affiliate-click')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'M03: Ghi nhận lượt click mở link mua hàng Affiliate & trả URL chuyển hướng',
  })
  recordAffiliateClick(
    @Param('id') id: string,
    @Body() body?: { userId?: number; sourceScreen?: string },
  ) {
    const found = this.products.find((p) => p.id === Number(id));
    if (!found) {
      throw new NotFoundException({
        errorCode: 'PRODUCT_NOT_FOUND',
        message: `Không tìm thấy sản phẩm #${id}`,
      });
    }
    found.clickCount += 1;
    return {
      productId: found.id,
      sku: found.sku,
      clickCount: found.clickCount,
      redirectUrl: found.affiliateUrl,
      sourceScreen: body?.sourceScreen ?? 'PRODUCT_DETAIL',
      clickedAt: new Date().toISOString(),
    };
  }

  @Get('discovery/home')
  @ApiOperation({
    summary:
      'M07: Trang chủ Daily Discovery (Featured Deals, Trending, Today Meaning, Price Collection)',
  })
  getDiscoveryHome() {
    const active = this.products.filter((p) => p.status === 'ACTIVE');
    return {
      todaysMeaning: {
        slug: 'biet-on',
        title: 'Biết ơn & Trân quý',
        quote:
          'Món quà ý nghĩa nhất không nằm ở giá trị vật chất, mà ở sự thấu hiểu người nhận.',
      },
      featuredDeals: active.filter((p) => p.originalPrice > p.price),
      trendingProducts: [...active].sort((a, b) => b.clickCount - a.clickCount),
      under500kCollection: active.filter((p) => p.price <= 500000),
    };
  }

  @Post('internal/products/candidates')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'API nội bộ cho SVC-3 (Matching) & SVC-4 (Reminder) truy vấn ứng viên sản phẩm (Hỗ trợ giả lập lỗi/delay để test Yêu cầu #8)',
  })
  async getCandidateProducts(
    @Body()
    body: {
      budgetMin?: number;
      budgetMax?: number;
      avoidSlugs?: string[];
      simulateDelayMs?: number;
      simulateFail?: boolean;
    },
  ) {
    if (body.simulateDelayMs && body.simulateDelayMs > 0) {
      await delay(body.simulateDelayMs);
    }
    if (body.simulateFail) {
      throw new ServiceUnavailableException({
        errorCode: 'SIMULATED_CATALOG_OUTAGE',
        message:
          'Giả lập lỗi sập hạ tầng tại SVC-2 (Catalog Service) để kiểm thử Saga & Circuit Breaker.',
      });
    }

    const avoid = new Set(body.avoidSlugs ?? []);
    const candidates = this.products.filter((p) => {
      if (p.status !== 'ACTIVE') return false;
      if (body.budgetMax && p.price > body.budgetMax) return false;
      if (p.tagSlugs.some((t) => avoid.has(t))) return false;
      return true;
    });

    return {
      totalCandidates: candidates.length,
      items: candidates,
    };
  }
}
