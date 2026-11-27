import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsNumber, IsOptional, Min } from 'class-validator';

export enum RecommendationSortBy {
  SCORE_DESC = 'SCORE_DESC',
  PRICE_ASC = 'PRICE_ASC',
  PRICE_DESC = 'PRICE_DESC',
}

export class FilterRecommendationsDto {
  @ApiProperty({
    example: 300000,
    required: false,
    description: 'Lọc giá tối thiểu (VND)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  minPrice?: number;

  @ApiProperty({
    example: 1000000,
    required: false,
    description: 'Lọc giá tối đa (VND)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  maxPrice?: number;

  @ApiProperty({
    example: 1,
    required: false,
    description:
      'Lọc theo tầng khớp (1: Khớp sở thích, 2: Khớp ngữ cảnh/ngân sách)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  tier?: number;

  @ApiProperty({
    example: RecommendationSortBy.SCORE_DESC,
    required: false,
    enum: RecommendationSortBy,
    default: RecommendationSortBy.SCORE_DESC,
    description: 'Tiêu chí sắp xếp: theo điểm phù hợp (mặc định) hoặc theo giá',
  })
  @IsOptional()
  @IsEnum(RecommendationSortBy)
  sortBy?: RecommendationSortBy = RecommendationSortBy.SCORE_DESC;
}
