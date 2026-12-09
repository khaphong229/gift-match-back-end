import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  CATALOG_MAX_PRICE_VND,
  emptyToUndefined,
  PG_INT4_MAX,
  sanitizeStrictIntArray,
  toNullableNumber,
  toOptionalNumber,
  trimIfString,
} from '../../../common/utils/catalog-validation.util';
import { CatalogProductItem } from '../../products/dto/products.dto';

export class CreateDiscoveryCollectionDto {
  @ApiProperty({ example: 'UNDER_300K' })
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  sectionType: string;

  @ApiProperty({ example: 'Quà tinh tế dưới 300k' })
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  title: string;

  @ApiPropertyOptional({
    example: 'Gợi ý món quà nhỏ gọn nhưng chứa đựng trọn vẹn thành ý.',
  })
  @IsOptional()
  @Transform(trimIfString)
  @IsString()
  @MaxLength(300)
  subtitle?: string;

  @ApiPropertyOptional({ example: 2 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  @Max(PG_INT4_MAX)
  meaningId?: number;

  @ApiPropertyOptional({ example: 300000 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(1)
  @Max(CATALOG_MAX_PRICE_VND)
  maxPriceFilter?: number;

  @ApiPropertyOptional({ example: '2026-11-18' })
  @IsOptional()
  @Transform(emptyToUndefined)
  @Transform(trimIfString)
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'displayDate phải theo định dạng YYYY-MM-DD.',
  })
  displayDate?: string;

  @ApiPropertyOptional({ example: 6, default: 0 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(0)
  @Max(10000)
  sortOrder?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ example: [101, 103, 105] })
  @ValidateIf((_, value) => value !== undefined)
  @Transform(sanitizeStrictIntArray)
  @IsArray()
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(PG_INT4_MAX, { each: true })
  productIds?: number[];
}

export class UpdateDiscoveryCollectionDto {
  @ApiPropertyOptional({ example: 'UNDER_300K' })
  @ValidateIf((_, value) => value !== undefined)
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  sectionType?: string;

  @ApiPropertyOptional({ example: 'Quà tinh tế dưới 300k (Cập nhật)' })
  @ValidateIf((_, value) => value !== undefined)
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  title?: string;

  @ApiPropertyOptional({ example: 'Mô tả bộ sưu tập mới.' })
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Transform(trimIfString)
  @IsString()
  @MaxLength(300)
  subtitle?: string | null;

  @ApiPropertyOptional({ example: 2, nullable: true })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @Transform(toNullableNumber)
  @IsInt()
  @Min(1)
  @Max(PG_INT4_MAX)
  meaningId?: number | null;

  @ApiPropertyOptional({ example: 300000, nullable: true })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @Transform(toNullableNumber)
  @IsInt()
  @Min(1)
  @Max(CATALOG_MAX_PRICE_VND)
  maxPriceFilter?: number | null;

  @ApiPropertyOptional({ example: '2026-11-18', nullable: true })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @Transform(trimIfString)
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'displayDate phải theo định dạng YYYY-MM-DD.',
  })
  displayDate?: string | null;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Transform(toOptionalNumber)
  @IsInt()
  @Min(0)
  @Max(10000)
  sortOrder?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ example: [101, 102] })
  @ValidateIf((_, value) => value !== undefined)
  @Transform(sanitizeStrictIntArray)
  @IsArray()
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(PG_INT4_MAX, { each: true })
  productIds?: number[];
}

export interface DiscoveryCollectionSummary {
  id: number;
  sectionType: string;
  title: string;
  subtitle: string | null;
  meaningId: number | null;
  meaningSlug: string | null;
  meaningName: string | null;
  maxPriceFilter: number | null;
  displayDate: string | null;
  sortOrder: number;
  isActive: boolean;
  productIds: number[];
  items: CatalogProductItem[];
}

export interface DiscoveryTodaysMeaningSummary {
  slug: string;
  title: string;
  description: string;
  quote: string;
  featuredProducts: CatalogProductItem[];
}

export interface DiscoveryHomeResponse {
  todaysMeaning: DiscoveryTodaysMeaningSummary;
  featuredDeals: CatalogProductItem[];
  dailyGiftIdeas: CatalogProductItem[];
  trendingProducts: CatalogProductItem[];
  under100kCollection: CatalogProductItem[];
  under500kCollection: CatalogProductItem[];
  collections: DiscoveryCollectionSummary[];
}

export const AFFILIATE_STATS_PERIOD_VALUES = ['7d', '30d', 'month'] as const;

export type AffiliateStatsPeriod =
  (typeof AFFILIATE_STATS_PERIOD_VALUES)[number];

export class AffiliateStatsQueryDto {
  @ApiPropertyOptional({
    enum: AFFILIATE_STATS_PERIOD_VALUES,
    default: '7d',
  })
  @IsOptional()
  @IsIn(AFFILIATE_STATS_PERIOD_VALUES)
  period?: AffiliateStatsPeriod;
}

export interface AffiliateMerchantStat {
  merchantSource: string;
  productCount: number;
  totalClicks: number;
}

export interface AffiliateSourceScreenStat {
  sourceScreen: string;
  totalClicks: number;
}

export interface AffiliateDailyClickStat {
  date: string;
  totalClicks: number;
}

export interface AffiliateProductTrackingStat {
  productId: number;
  trackedClicks: number;
  matchingClicks: number;
}

export interface AffiliateStatsResponse {
  totalProducts: number;
  activeProducts: number;
  totalClicks: number;
  clicksLast7Days: number;
  period?: AffiliateStatsPeriod;
  periodClicks?: number;
  trackedClicksTotal?: number;
  byMerchant: AffiliateMerchantStat[];
  bySourceScreen: AffiliateSourceScreenStat[];
  dailyClicks?: AffiliateDailyClickStat[];
  topProductTracking?: AffiliateProductTrackingStat[];
  topTrendingProducts: CatalogProductItem[];
}
