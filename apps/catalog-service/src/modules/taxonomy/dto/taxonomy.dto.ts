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
  @IsString({ message: 'Tên Tag phải là chuỗi ký tự.' })
  @IsNotEmpty({ message: 'Vui lòng nhập tên Tag.' })
  @MaxLength(100, { message: 'Tên Tag không được vượt quá 100 ký tự.' })
  name: string;

  @ApiPropertyOptional({ example: 'do-gom-thu-cong' })
  @IsOptional()
  @Transform(emptyToUndefined)
  @Transform(trimIfString)
  @IsString({ message: 'Slug Tag phải là chuỗi ký tự.' })
  @MaxLength(120, { message: 'Slug Tag không được vượt quá 120 ký tự.' })
  slug?: string;

  @ApiProperty({ example: 'INTEREST' })
  @Transform(trimIfString)
  @IsString({ message: 'Nhóm phân loại Tag phải là chuỗi ký tự.' })
  @IsNotEmpty({ message: 'Vui lòng chọn nhóm phân loại Tag.' })
  @MaxLength(30, {
    message: 'Nhóm phân loại Tag không được vượt quá 30 ký tự.',
  })
  category: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean({ message: 'Trạng thái hoạt động phải là kiểu boolean.' })
  isActive?: boolean;
}

export class UpdateTagDto {
  @ApiPropertyOptional({ example: 'Đồ gốm Bát Tràng' })
  @IsOptional()
  @Transform(trimIfString)
  @IsString({ message: 'Tên Tag phải là chuỗi ký tự.' })
  @IsNotEmpty({ message: 'Tên Tag không được để trống.' })
  @MaxLength(100, { message: 'Tên Tag không được vượt quá 100 ký tự.' })
  name?: string;

  @ApiPropertyOptional({ example: 'do-gom-bat-trang' })
  @IsOptional()
  @Transform(emptyToUndefined)
  @Transform(trimIfString)
  @IsString({ message: 'Slug Tag phải là chuỗi ký tự.' })
  @MaxLength(120, { message: 'Slug Tag không được vượt quá 120 ký tự.' })
  slug?: string;

  @ApiPropertyOptional({ example: 'INTEREST' })
  @IsOptional()
  @Transform(trimIfString)
  @IsString({ message: 'Nhóm phân loại Tag phải là chuỗi ký tự.' })
  @IsNotEmpty({ message: 'Nhóm phân loại Tag không được để trống.' })
  @MaxLength(30, {
    message: 'Nhóm phân loại Tag không được vượt quá 30 ký tự.',
  })
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'Trạng thái hoạt động phải là kiểu boolean.' })
  isActive?: boolean;
}

export class CreateGiftMeaningDto {
  @ApiProperty({ example: 'Tri ân & Kính trọng' })
  @Transform(trimIfString)
  @IsString({ message: 'Tên ý nghĩa phải là chuỗi ký tự.' })
  @IsNotEmpty({ message: 'Vui lòng nhập tên ý nghĩa món quà.' })
  @MaxLength(100, { message: 'Tên ý nghĩa không được vượt quá 100 ký tự.' })
  name: string;

  @ApiPropertyOptional({ example: 'tri-an' })
  @IsOptional()
  @Transform(emptyToUndefined)
  @Transform(trimIfString)
  @IsString({ message: 'Slug ý nghĩa phải là chuỗi ký tự.' })
  @MaxLength(120, { message: 'Slug ý nghĩa không được vượt quá 120 ký tự.' })
  slug?: string;

  @ApiProperty({
    example: 'Gửi gắm lòng biết ơn đến thầy cô và người đi trước.',
  })
  @Transform(trimIfString)
  @IsString({ message: 'Mô tả ý nghĩa phải là chuỗi ký tự.' })
  @IsNotEmpty({ message: 'Vui lòng nhập mô tả ý nghĩa món quà.' })
  @MaxLength(500, { message: 'Mô tả ý nghĩa không được vượt quá 500 ký tự.' })
  description: string;

  @ApiPropertyOptional({ example: 'Trân trọng từng bài học và sự dẫn dắt.' })
  @IsOptional()
  @IsString({ message: 'Câu chúc mặc định phải là chuỗi ký tự.' })
  @MaxLength(300, {
    message: 'Câu chúc mặc định không được vượt quá 300 ký tự.',
  })
  defaultQuote?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean({ message: 'Trạng thái hoạt động phải là kiểu boolean.' })
  isActive?: boolean;
}

export class UpdateGiftMeaningDto {
  @ApiPropertyOptional({ example: 'Tri ân & Kính trọng' })
  @IsOptional()
  @Transform(trimIfString)
  @IsString({ message: 'Tên ý nghĩa phải là chuỗi ký tự.' })
  @IsNotEmpty({ message: 'Tên ý nghĩa không được để trống.' })
  @MaxLength(100, { message: 'Tên ý nghĩa không được vượt quá 100 ký tự.' })
  name?: string;

  @ApiPropertyOptional({ example: 'tri-an' })
  @IsOptional()
  @Transform(emptyToUndefined)
  @Transform(trimIfString)
  @IsString({ message: 'Slug ý nghĩa phải là chuỗi ký tự.' })
  @MaxLength(120, { message: 'Slug ý nghĩa không được vượt quá 120 ký tự.' })
  slug?: string;

  @ApiPropertyOptional({ example: 'Mô tả mới cho ý nghĩa món quà.' })
  @IsOptional()
  @Transform(trimIfString)
  @IsString({ message: 'Mô tả ý nghĩa phải là chuỗi ký tự.' })
  @IsNotEmpty({ message: 'Mô tả ý nghĩa không được để trống.' })
  @MaxLength(500, { message: 'Mô tả ý nghĩa không được vượt quá 500 ký tự.' })
  description?: string;

  @ApiPropertyOptional({ example: 'Câu chúc mặc định mới.' })
  @IsOptional()
  @IsString({ message: 'Câu chúc mặc định phải là chuỗi ký tự.' })
  @MaxLength(300, {
    message: 'Câu chúc mặc định không được vượt quá 300 ký tự.',
  })
  defaultQuote?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean({ message: 'Trạng thái hoạt động phải là kiểu boolean.' })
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
