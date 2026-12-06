import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const MAX_RECIPIENT_BUDGET = 999_999_999_999;
export const MAX_RECIPIENT_TAGS_PER_TYPE = 30;
export const MAX_RECIPIENT_FAVORITE_BRANDS = 20;

export function trimString({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

/**
 * Các trường tùy chọn dùng chung giữa tạo mới và cập nhật hồ sơ người nhận.
 * Ở API cập nhật: bỏ trống (`undefined`) nghĩa là giữ nguyên, gửi `null` nghĩa là xóa giá trị.
 */
export class RecipientProfileFieldsDto {
  @ApiPropertyOptional({ example: 'FEMALE', nullable: true })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(20)
  gender?: string | null;

  @ApiPropertyOptional({
    example: '1972-10-15',
    nullable: true,
    description: 'Ngày sinh định dạng YYYY-MM-DD',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'birthday phải có định dạng YYYY-MM-DD',
  })
  birthday?: string | null;

  @ApiPropertyOptional({
    example: true,
    description: 'Ngày sinh tính theo âm lịch',
  })
  @IsOptional()
  @IsBoolean()
  isLunarBirthDate?: boolean | null;

  @ApiPropertyOptional({
    example: '46_60',
    nullable: true,
    description: 'Nhóm tuổi, ví dụ 18_25, 26_35, 36_45, 46_60',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(30)
  ageGroup?: string | null;

  @ApiPropertyOptional({
    example: ['tra-thao-moc', 'cham-soc-suc-khoe'],
    description: 'Slug tag sở thích (tham chiếu logic sang catalog_db.tag)',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_RECIPIENT_TAGS_PER_TYPE)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  interestSlugs?: string[] | null;

  @ApiPropertyOptional({
    example: ['nuoc-hoa-nong'],
    description: 'Slug tag cần tránh khi chọn quà',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_RECIPIENT_TAGS_PER_TYPE)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  avoidSlugs?: string[] | null;

  @ApiPropertyOptional({
    example: ['Bảo Lộc Silk', "L'angfarm"],
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_RECIPIENT_FAVORITE_BRANDS)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  favoriteBrands?: string[] | null;

  @ApiPropertyOptional({
    example: { shirt: 'L', shoe: '37' },
    description: 'Kích cỡ (áo, giày, nhẫn...) dạng key → value',
    type: 'object',
    additionalProperties: { type: 'string' },
  })
  @IsOptional()
  @IsObject()
  sizes?: Record<string, string> | null;

  @ApiPropertyOptional({ example: 300000, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_RECIPIENT_BUDGET)
  budgetMin?: number | null;

  @ApiPropertyOptional({ example: 1500000, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_RECIPIENT_BUDGET)
  budgetMax?: number | null;

  @ApiPropertyOptional({
    example: 'Thích đồ công nghệ',
    nullable: true,
    description: 'Ghi chú cá nhân (lưu vào personal_notes)',
  })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string | null;

  @ApiPropertyOptional({ example: 'Tránh nước hoa mùi nồng', nullable: true })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  avoidNotes?: string | null;
}
