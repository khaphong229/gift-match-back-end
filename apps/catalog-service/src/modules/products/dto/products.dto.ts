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
  CATALOG_ADMIN_MAX_LIST_LIMIT,
  CATALOG_MAX_CSV_BYTES,
  CATALOG_MAX_LIST_LIMIT,
  CATALOG_MAX_PRICE_VND,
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
    example: 'me,ban-be',
    description:
      'Slug nhóm Đối tượng nhận quà (RELATIONSHIP), cách nhau bởi dấu phẩy',
  })
  @IsOptional()
  @Transform(({ value }) =>
    Array.isArray(value) ? value.join(',') : (value as string | undefined),
  )
  @IsString()
  recipient?: string;

  @ApiPropertyOptional({
    example: '26_35,36_45',
    description: 'Slug nhóm Độ tuổi (AGE_GROUP), cách nhau bởi dấu phẩy',
  })
  @IsOptional()
  @Transform(({ value }) =>
    Array.isArray(value) ? value.join(',') : (value as string | undefined),
  )
  @IsString()
  ageGroup?: string;

  @ApiPropertyOptional({
    example: 'sinh-nhat,valentine',
    description:
      'Slug nhóm Mục đích & Dịp tặng (OCCASION), cách nhau bởi dấu phẩy',
  })
  @IsOptional()
  @Transform(({ value }) =>
    Array.isArray(value) ? value.join(',') : (value as string | undefined),
  )
  @IsString()
  occasion?: string;

  @ApiPropertyOptional({
    example: 'tra-thao-moc,nen-thom',
    description: 'Slug nhóm Loại sản phẩm (INTEREST), cách nhau bởi dấu phẩy',
  })
  @IsOptional()
  @Transform(({ value }) =>
    Array.isArray(value) ? value.join(',') : (value as string | undefined),
  )
  @IsString()
  productType?: string;

  @ApiPropertyOptional({
    example: 'ha-noi,da-lat',
    description:
      'Slug nhóm Khu vực & Địa điểm (LOCATION), cách nhau bởi dấu phẩy',
  })
  @IsOptional()
  @Transform(({ value }) =>
    Array.isArray(value) ? value.join(',') : (value as string | undefined),
  )
  @IsString()
  location?: string;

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
  @IsString({ message: 'Mã SKU phải là chuỗi ký tự.' })
  @IsNotEmpty({ message: 'Vui lòng nhập mã SKU sản phẩm.' })
  @MaxLength(64, { message: 'Mã SKU không được vượt quá 64 ký tự.' })
  sku: string;

  @ApiProperty({
    example: 'Bộ quà Trà Thảo Mộc Đông Trùng Hạ Thảo Thượng Hạng',
  })
  @Transform(trimIfString)
  @IsString({ message: 'Tên sản phẩm phải là chuỗi ký tự.' })
  @IsNotEmpty({ message: 'Vui lòng nhập tên sản phẩm.' })
  @MaxLength(200, { message: 'Tên sản phẩm không được vượt quá 200 ký tự.' })
  name: string;

  @ApiProperty({ example: 650000 })
  @Type(() => Number)
  @IsNumber({}, { message: 'Giá bán phải là số hợp lệ.' })
  @Min(1, { message: 'Giá bán phải lớn hơn 0đ.' })
  @Max(CATALOG_MAX_PRICE_VND, {
    message: 'Giá bán vượt quá giới hạn cho phép.',
  })
  price: number;

  @ApiPropertyOptional({ example: 820000 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsNumber({}, { message: 'Giá gốc phải là số hợp lệ.' })
  @Min(1, { message: 'Giá gốc phải lớn hơn 0đ.' })
  @Max(CATALOG_MAX_PRICE_VND, {
    message: 'Giá gốc vượt quá giới hạn cho phép.',
  })
  originalPrice?: number;

  @ApiPropertyOptional({
    example: 'https://images.unsplash.com/photo-1544787219-7f47ccb76574',
  })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString({ message: 'Đường dẫn ảnh đại diện phải là chuỗi URL hợp lệ.' })
  @MaxLength(500, {
    message: 'Đường dẫn ảnh đại diện không được vượt quá 500 ký tự.',
  })
  thumbnailUrl?: string;

  @ApiProperty({ example: 'https://shopee.vn/giftmatch-tea-101' })
  @Transform(trimIfString)
  @IsString({ message: 'Đường dẫn mua hàng (Affiliate URL) phải là chuỗi.' })
  @IsNotEmpty({
    message: 'Vui lòng nhập đường dẫn mua hàng (Affiliate URL).',
  })
  affiliateUrl: string;

  @ApiPropertyOptional({ example: 'SHOPEE' })
  @IsOptional()
  @IsString({ message: 'Nguồn sàn TMĐT phải là chuỗi ký tự.' })
  @MaxLength(50, { message: 'Nguồn sàn TMĐT không được vượt quá 50 ký tự.' })
  merchantSource?: string;

  @ApiProperty({
    example: 'Chúc người nhận luôn bình an, khỏe mạnh và thư thái',
  })
  @IsOptional()
  @IsString({ message: 'Thông điệp ý nghĩa riêng phải là chuỗi ký tự.' })
  @MaxLength(300, {
    message: 'Thông điệp ý nghĩa riêng không được vượt quá 300 ký tự.',
  })
  customMeaningText: string;

  @ApiPropertyOptional({ example: 'Mô tả chi tiết sản phẩm...' })
  @IsOptional()
  @IsString({ message: 'Mô tả sản phẩm phải là chuỗi ký tự.' })
  description?: string;

  @ApiPropertyOptional({
    example: ['tra-thao-moc', 'cham-soc-suc-khoe', 'mother', '46_60'],
  })
  @IsOptional()
  @IsArray({ message: 'Danh sách tag phải là mảng chuỗi.' })
  @IsString({ each: true, message: 'Mỗi tag phải là chuỗi slug hợp lệ.' })
  tagSlugs?: string[];

  @ApiPropertyOptional({ example: ['suc-khoe', 'biet-on'] })
  @IsOptional()
  @IsArray({ message: 'Danh sách ý nghĩa phải là mảng chuỗi.' })
  @IsString({ each: true, message: 'Mỗi ý nghĩa phải là chuỗi slug hợp lệ.' })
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

  @ApiPropertyOptional({ example: 'SHOPEE' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  merchantSource?: string;

  @ApiPropertyOptional({ example: 'GM-TEA' })
  @IsOptional()
  @IsString()
  q?: string;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(0)
  offset?: number;

  @ApiPropertyOptional({ example: 500 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  @Max(CATALOG_ADMIN_MAX_LIST_LIMIT)
  limit?: number;
}

export class UpdateProductDto {
  @ApiPropertyOptional({ example: 'Hộp Quà Trà Thảo Mộc Thượng Hạng (Mới)' })
  @IsOptional()
  @Transform(trimIfString)
  @IsString({ message: 'Tên sản phẩm phải là chuỗi ký tự.' })
  @IsNotEmpty({ message: 'Tên sản phẩm không được để trống.' })
  @MaxLength(200, { message: 'Tên sản phẩm không được vượt quá 200 ký tự.' })
  name?: string;

  @ApiPropertyOptional({ example: 680000 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsNumber({}, { message: 'Giá bán phải là số hợp lệ.' })
  @Min(1, { message: 'Giá bán phải lớn hơn 0đ.' })
  @Max(CATALOG_MAX_PRICE_VND, {
    message: 'Giá bán vượt quá giới hạn cho phép.',
  })
  price?: number;

  @ApiPropertyOptional({ example: 850000 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsNumber({}, { message: 'Giá gốc phải là số hợp lệ.' })
  @Min(1, { message: 'Giá gốc phải lớn hơn 0đ.' })
  @Max(CATALOG_MAX_PRICE_VND, {
    message: 'Giá gốc vượt quá giới hạn cho phép.',
  })
  originalPrice?: number;

  @ApiPropertyOptional({
    example: 'https://images.unsplash.com/photo-1544787219-7f47ccb76574',
  })
  @IsOptional()
  @Transform(emptyToUndefined)
  @Transform(trimIfString)
  @IsString({ message: 'Đường dẫn ảnh đại diện phải là chuỗi URL hợp lệ.' })
  @MaxLength(500, {
    message: 'Đường dẫn ảnh đại diện không được vượt quá 500 ký tự.',
  })
  thumbnailUrl?: string;

  @ApiPropertyOptional({ example: 'https://shopee.vn/giftmatch-tea-101' })
  @IsOptional()
  @Transform(trimIfString)
  @IsString({ message: 'Đường dẫn mua hàng (Affiliate URL) phải là chuỗi.' })
  @IsNotEmpty({
    message: 'Đường dẫn mua hàng (Affiliate URL) không được để trống.',
  })
  affiliateUrl?: string;

  @ApiPropertyOptional({ example: 'SHOPEE' })
  @IsOptional()
  @IsString({ message: 'Nguồn sàn TMĐT phải là chuỗi ký tự.' })
  @MaxLength(50, { message: 'Nguồn sàn TMĐT không được vượt quá 50 ký tự.' })
  merchantSource?: string;

  @ApiPropertyOptional({
    example: 'Chúc người nhận luôn bình an, khỏe mạnh và thư thái',
  })
  @IsOptional()
  @IsString({ message: 'Thông điệp ý nghĩa riêng phải là chuỗi ký tự.' })
  @MaxLength(300, {
    message: 'Thông điệp ý nghĩa riêng không được vượt quá 300 ký tự.',
  })
  customMeaningText?: string;

  @ApiPropertyOptional({ example: 'Mô tả chi tiết sản phẩm...' })
  @IsOptional()
  @IsString({ message: 'Mô tả sản phẩm phải là chuỗi ký tự.' })
  description?: string;

  @ApiPropertyOptional({ example: ['tra-thao-moc', 'mother'] })
  @IsOptional()
  @IsArray({ message: 'Danh sách tag phải là mảng chuỗi.' })
  @IsString({ each: true, message: 'Mỗi tag phải là chuỗi slug hợp lệ.' })
  tagSlugs?: string[];

  @ApiPropertyOptional({ example: ['suc-khoe', 'biet-on'] })
  @IsOptional()
  @IsArray({ message: 'Danh sách ý nghĩa phải là mảng chuỗi.' })
  @IsString({ each: true, message: 'Mỗi ý nghĩa phải là chuỗi slug hợp lệ.' })
  meaningSlugs?: string[];

  @ApiPropertyOptional({ enum: PRODUCT_STATUS_VALUES })
  @IsOptional()
  @IsIn(PRODUCT_STATUS_VALUES, {
    message: 'Trạng thái sản phẩm không hợp lệ (ACTIVE, HIDDEN, OUT_OF_STOCK).',
  })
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
