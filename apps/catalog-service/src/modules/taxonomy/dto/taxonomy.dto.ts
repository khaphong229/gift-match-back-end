import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import {
  emptyToUndefined,
  trimIfString,
} from '../../../common/utils/catalog-validation.util';

export class CreateTagDto {
  @ApiProperty({ example: 'Đồ gốm thủ công' })
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @ApiPropertyOptional({ example: 'do-gom-thu-cong' })
  @IsOptional()
  @Transform(emptyToUndefined)
  @Transform(trimIfString)
  @IsString()
  @MaxLength(120)
  slug?: string;

  @ApiProperty({ example: 'INTEREST' })
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  category: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateTagDto {
  @ApiPropertyOptional({ example: 'Đồ gốm Bát Tràng' })
  @IsOptional()
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ example: 'do-gom-bat-trang' })
  @IsOptional()
  @Transform(emptyToUndefined)
  @Transform(trimIfString)
  @IsString()
  @MaxLength(120)
  slug?: string;

  @ApiPropertyOptional({ example: 'INTEREST' })
  @IsOptional()
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(30)
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateGiftMeaningDto {
  @ApiProperty({ example: 'Tri ân & Kính trọng' })
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  @ApiPropertyOptional({ example: 'tri-an' })
  @IsOptional()
  @Transform(emptyToUndefined)
  @Transform(trimIfString)
  @IsString()
  @MaxLength(120)
  slug?: string;

  @ApiProperty({
    example: 'Gửi gắm lòng biết ơn đến thầy cô và người đi trước.',
  })
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  description: string;

  @ApiPropertyOptional({ example: 'Trân trọng từng bài học và sự dẫn dắt.' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  defaultQuote?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateGiftMeaningDto {
  @ApiPropertyOptional({ example: 'Tri ân & Kính trọng' })
  @IsOptional()
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({ example: 'tri-an' })
  @IsOptional()
  @Transform(emptyToUndefined)
  @Transform(trimIfString)
  @IsString()
  @MaxLength(120)
  slug?: string;

  @ApiPropertyOptional({ example: 'Mô tả mới cho ý nghĩa món quà.' })
  @IsOptional()
  @Transform(trimIfString)
  @IsString()
  @IsNotEmpty()
  description?: string;

  @ApiPropertyOptional({ example: 'Câu chúc mặc định mới.' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  defaultQuote?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export interface CatalogTagSummary {
  id: number;
  name: string;
  slug: string;
  category: string;
  isActive?: boolean;
}

export interface CatalogMeaningSummary {
  id: number;
  name: string;
  slug: string;
  description: string;
  defaultQuote: string | null;
  isActive?: boolean;
}
