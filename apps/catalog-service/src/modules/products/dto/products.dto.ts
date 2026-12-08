import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  CATALOG_MAX_CSV_BYTES,
  CATALOG_MAX_LIST_LIMIT,
  emptyToUndefined,
  PG_INT4_MAX,
  toOptionalNumber,
  trimIfString,
} from '../../../common/utils/catalog-validation.util';
import { ProductStatus } from '../../../entities/product.entity';
import {
  CatalogMeaningSummary,
  CatalogTagSummary,
} from '../../taxonomy/dto/taxonomy.dto';

export const PRODUCT_STATUS_VALUES = [
  'ACTIVE',
  'HIDDEN',
  'OUT_OF_STOCK',
] as const;

export const PRODUCT_SORT_OPTIONS = [
  'popular',
  'price_asc',
  'price_desc',
  'rating',
  'newest',
] as const;

export type ProductSortOption = (typeof PRODUCT_SORT_OPTIONS)[number];

export class ListProductsQueryDto {
  @ApiPropertyOptional({ example: 100000 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsNumber()
  @Min(0)
  minPrice?: number;

  @ApiPropertyOptional({ example: 900000 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsNumber()
  @Min(0)
  maxPrice?: number;

  @ApiPropertyOptional({
    example: 50,
    description: 'Giới hạn số bản ghi trả về (1..100)',
  })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  @Max(CATALOG_MAX_LIST_LIMIT)
  limit?: number;

  @ApiPropertyOptional({
    example: 'tra-thao-moc,mother',
    description: 'Một hoặc nhiều slug Tag cách nhau bởi dấu phẩy',
  })
  @IsOptional()
  @Transform(({ value }) =>
    Array.isArray(value) ? value.join(',') : (value as string | undefined),
  )
  @IsString()
  tag?: string;

  @ApiPropertyOptional({
    example: 'biet-on,suc-khoe',
    description: 'Một hoặc nhiều slug Ý nghĩa món quà cách nhau bởi dấu phẩy',
  })
  @IsOptional()
  @Transform(({ value }) =>
    Array.isArray(value) ? value.join(',') : (value as string | undefined),
  )
  @IsString()
  meaning?: string;

  @ApiPropertyOptional({ example: 'SHOPEE' })
  @IsOptional()
  @IsString()
  merchantSource?: string;

  @ApiPropertyOptional({ example: 'trà thảo mộc' })
  @IsOptional()
  @IsString()
  q?: string;

  @ApiPropertyOptional({
    enum: PRODUCT_SORT_OPTIONS,
    default: 'popular',
  })
  @IsOptional()
  @IsIn(PRODUCT_SORT_OPTIONS)
  sort?: ProductSortOption;
}

export class CreateProductDto {
  @ApiProperty({ example: 'GM-TEA-101' })
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  sku: string;

  @ApiProperty({
    example: 'Bộ quà Trà Thảo Mộc Đông Trùng Hạ Thảo Thượng Hạng',
  })
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name: string;

  @ApiProperty({ example: 650000 })
  @Type(() => Number)
  @IsNumber()
  price: number;

  @ApiPropertyOptional({ example: 820000 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsNumber()
  originalPrice?: number;

  @ApiPropertyOptional({
    example: 'https://images.unsplash.com/photo-1544787219-7f47ccb76574',
  })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  @MaxLength(500)
  thumbnailUrl?: string;

  @ApiProperty({ example: 'https://shopee.vn/giftmatch-tea-101' })
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  affiliateUrl: string;

  @ApiPropertyOptional({ example: 'SHOPEE' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  merchantSource?: string;

  @ApiProperty({
    example: 'Chúc người nhận luôn bình an, khỏe mạnh và thư thái',
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  customMeaningText: string;

  @ApiPropertyOptional({ example: 'Mô tả chi tiết sản phẩm...' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({
    example: ['tra-thao-moc', 'cham-soc-suc-khoe', 'mother', '46_60'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tagSlugs?: string[];

  @ApiPropertyOptional({ example: ['suc-khoe', 'biet-on'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  meaningSlugs?: string[];
}

export class RecordAffiliateClickDto {
  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PG_INT4_MAX)
  recipientId?: number;

  @ApiPropertyOptional({ example: 'PRODUCT_DETAIL' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  sourceScreen?: string;
}

export class CandidateProductsDto {
  @ApiPropertyOptional({ example: 200000 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  budgetMin?: number;

  @ApiPropertyOptional({ example: 800000 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  budgetMax?: number;

  @ApiPropertyOptional({ example: ['nuoc-hoa-nong'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  avoidSlugs?: string[];

  @ApiPropertyOptional({ example: ['nước hoa', 'chocolate'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  avoidKeywords?: string[];

  @ApiPropertyOptional({ example: 'FEMALE' })
  @IsOptional()
  @IsString()
  gender?: string;

  @ApiPropertyOptional({ example: 'FEMALE' })
  @IsOptional()
  @IsString()
  targetGender?: string;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(10000)
  simulateDelayMs?: number;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  simulateFail?: boolean;
}

export class AdminListProductsQueryDto {
  @ApiPropertyOptional({ enum: PRODUCT_STATUS_VALUES })
  @IsOptional()
  @IsIn(PRODUCT_STATUS_VALUES)
  status?: ProductStatus;

  @ApiPropertyOptional({ example: 'GM-TEA' })
  @IsOptional()
  @IsString()
  q?: string;

  @ApiPropertyOptional({ example: 50 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  @Max(CATALOG_MAX_LIST_LIMIT)
  limit?: number;
}

export class UpdateProductDto {
  @ApiPropertyOptional({ example: 'Hộp Quà Trà Thảo Mộc Thượng Hạng (Mới)' })
  @IsOptional()
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional({ example: 680000 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsNumber()
  price?: number;

  @ApiPropertyOptional({ example: 850000 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsNumber()
  originalPrice?: number;

  @ApiPropertyOptional({
    example: 'https://images.unsplash.com/photo-1544787219-7f47ccb76574',
  })
  @IsOptional()
  @Transform(trimIfString)
  @IsString()
  @MaxLength(500)
  thumbnailUrl?: string;

  @ApiPropertyOptional({ example: 'https://shopee.vn/giftmatch-tea-101' })
  @IsOptional()
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  affiliateUrl?: string;

  @ApiPropertyOptional({ example: 'SHOPEE' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  merchantSource?: string;

  @ApiPropertyOptional({
    example: 'Chúc người nhận luôn bình an, khỏe mạnh và thư thái',
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  customMeaningText?: string;

  @ApiPropertyOptional({ example: 'Mô tả chi tiết sản phẩm...' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: ['tra-thao-moc', 'mother'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tagSlugs?: string[];

  @ApiPropertyOptional({ example: ['suc-khoe', 'biet-on'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  meaningSlugs?: string[];

  @ApiPropertyOptional({ enum: PRODUCT_STATUS_VALUES })
  @IsOptional()
  @IsIn(PRODUCT_STATUS_VALUES)
  status?: ProductStatus;
}

export class UpdateProductStatusDto {
  @ApiProperty({ enum: PRODUCT_STATUS_VALUES, example: 'OUT_OF_STOCK' })
  @IsIn(PRODUCT_STATUS_VALUES)
  status: ProductStatus;
}

export class ImportProductsCsvDto {
  @ApiProperty({
    example:
      'sku,name,price,originalPrice,thumbnailUrl,affiliateUrl,merchantSource,customMeaningText,tagSlugs,meaningSlugs\nGM-CSV-201,Hộp Quà Trà Sen,290000,350000,https://images.unsplash.com/photo-1544787219-7f47ccb76574,https://shopee.vn/tea-201,SHOPEE,Chúc bình an,tra-thao-moc|mother,suc-khoe|biet-on',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(CATALOG_MAX_CSV_BYTES)
  csvContent: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}

export const AFFILIATE_MERCHANT_VALUES = [
  'SHOPEE',
  'TIKTOK',
  'LAZADA',
  'TIKI',
] as const;

export type AffiliateMerchantSource =
  (typeof AFFILIATE_MERCHANT_VALUES)[number];

export class AffiliatePartnerItemDto {
  @ApiProperty({ example: 'SP-API-9001' })
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  externalItemId: string;

  @ApiProperty({ example: 'GM-API-SP-9001' })
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  sku: string;

  @ApiProperty({ example: 'Bộ Quà Trà Hoa Cúc Mật Ong Rừng (Shopee Mall)' })
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name: string;

  @ApiProperty({ example: 320000 })
  @Type(() => Number)
  @IsNumber()
  price: number;

  @ApiPropertyOptional({ example: 420000 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsNumber()
  originalPrice?: number;

  @ApiProperty({ example: 'https://shopee.vn/giftmatch-api-tea-9001' })
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  affiliateUrl: string;

  @ApiPropertyOptional({
    example: 'https://images.unsplash.com/photo-1544787219-7f47ccb76574',
  })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  @MaxLength(500)
  thumbnailUrl?: string;

  @ApiProperty({ example: 'Chúc người thân luôn bình an và thư thái' })
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  customMeaningText: string;

  @ApiPropertyOptional({ example: ['tra-thao-moc'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tagSlugs?: string[];

  @ApiPropertyOptional({ example: ['suc-khoe', 'biet-on'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  meaningSlugs?: string[];
}

export class SyncAffiliateFeedDto {
  @ApiPropertyOptional({
    enum: AFFILIATE_MERCHANT_VALUES,
    default: 'SHOPEE',
  })
  @IsOptional()
  @IsIn(AFFILIATE_MERCHANT_VALUES)
  merchantSource?: AffiliateMerchantSource;

  @ApiPropertyOptional({
    example: 'https://partner.shopee.vn/affiliate/v1/gifts.json',
  })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  @MaxLength(500)
  feedUrl?: string;

  @ApiPropertyOptional({ type: [AffiliatePartnerItemDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AffiliatePartnerItemDto)
  items?: AffiliatePartnerItemDto[];

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}

export interface AffiliateProviderSummary {
  merchantSource: AffiliateMerchantSource;
  displayName: string;
  feedConfigured: boolean;
  mode: 'REMOTE_FEED' | 'PARTNER_ADAPTER';
  syncedProductsCount: number;
}

export interface AffiliateClickClientContext {
  userId: number | null;
  ipAddress: string | null;
  userAgent: string | null;
}

export type CandidateProductsInput = CandidateProductsDto;

export interface CatalogProductItem {
  id: number;
  sku: string;
  name: string;
  slug: string;
  description: string | null;
  price: number;
  originalPrice: number | null;
  thumbnailUrl: string;
  images: string[];
  affiliateUrl: string;
  merchantSource: string;
  externalItemId: string | null;
  customMeaningText: string;
  rating: number;
  reviewCount: number;
  clickCount: number;
  status: ProductStatus;
  tagSlugs: string[];
  meaningSlugs: string[];
  tags: CatalogTagSummary[];
  meanings: CatalogMeaningSummary[];
  createdAt?: string;
  updatedAt?: string;
}
