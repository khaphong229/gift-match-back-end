import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_INT4 } from '../../recipients/dto/create-recipient.dto';
import {
  MAX_RECIPIENT_BUDGET,
  trimString,
} from '../../recipients/dto/recipient-profile-fields.dto';
import {
  RECIPIENT_GIFT_SOURCES,
  RECIPIENT_GIFT_STATUSES,
} from '../entities/recipient-gift.entity';
import type {
  RecipientGiftSource,
  RecipientGiftStatus,
} from '../entities/recipient-gift.entity';

/** Ngày dạng `YYYY-MM-DD` (cột `DATE`). */
export const GIFT_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class SaveRecipientGiftDto {
  @ApiProperty({ example: 101, description: 'ID sản phẩm bên catalog-service' })
  @Type(() => Number)
  @IsInt({ message: 'productId phải là số nguyên' })
  @Min(1, { message: 'productId phải lớn hơn 0' })
  @Max(MAX_INT4, { message: 'productId vượt quá giới hạn cho phép' })
  productId: number;

  @ApiPropertyOptional({ example: 'Sinh nhật' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(50)
  occasion?: string;

  @ApiPropertyOptional({ enum: RECIPIENT_GIFT_SOURCES, default: 'CATALOG' })
  @IsOptional()
  @IsIn(RECIPIENT_GIFT_SOURCES)
  source?: RecipientGiftSource;

  @ApiPropertyOptional({ description: 'Phiên gợi ý quà (khi lưu từ matching)' })
  @IsOptional()
  @IsUUID()
  matchingSessionId?: string;

  @ApiPropertyOptional({ example: 9.6 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(0)
  @Max(999.9)
  matchScore?: number;

  @ApiPropertyOptional({ example: ['Hợp sở thích trà'], type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  matchReasons?: string[];
}

export class MarkRecipientGiftGiftedDto {
  @ApiProperty({ example: '2026-12-08', description: 'Ngày tặng (YYYY-MM-DD)' })
  @Matches(GIFT_DATE_PATTERN, { message: 'giftedDate phải có dạng YYYY-MM-DD' })
  giftedDate: string;

  @ApiPropertyOptional({
    example: 650000,
    description: 'Giá thực trả; bỏ trống thì giữ giá lúc lưu',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_RECIPIENT_BUDGET)
  price?: number;

  @ApiPropertyOptional({ example: 'Sinh nhật' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(50)
  occasion?: string;

  @ApiPropertyOptional({ example: 'Mẹ rất thích' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

/** Sửa thông tin món quà; gửi chuỗi rỗng để xóa dịp/ghi chú. `giftedDate` chỉ áp dụng cho món đã tặng. */
export class UpdateRecipientGiftDto {
  @ApiPropertyOptional({ example: '2026-12-08' })
  @IsOptional()
  @Matches(GIFT_DATE_PATTERN, { message: 'giftedDate phải có dạng YYYY-MM-DD' })
  giftedDate?: string;

  @ApiPropertyOptional({ example: 650000 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_RECIPIENT_BUDGET)
  price?: number;

  @ApiPropertyOptional({ example: 'Sinh nhật' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(50)
  occasion?: string;

  @ApiPropertyOptional({ example: 'Mẹ rất thích' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class ListRecipientGiftsQueryDto {
  @ApiPropertyOptional({ enum: RECIPIENT_GIFT_STATUSES })
  @IsOptional()
  @IsIn(RECIPIENT_GIFT_STATUSES)
  status?: RecipientGiftStatus;

  @ApiPropertyOptional({
    example: 2025,
    description: 'Năm tặng (lọc món đã tặng)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2100)
  year?: number;

  @ApiPropertyOptional({ example: 'Sinh nhật' })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(50)
  occasion?: string;
}

export class RecipientGiftSavedStatusQueryDto {
  @ApiProperty({ example: 101 })
  @Type(() => Number)
  @IsInt({ message: 'productId phải là số nguyên' })
  @Min(1, { message: 'productId phải lớn hơn 0' })
  @Max(MAX_INT4, { message: 'productId vượt quá giới hạn cho phép' })
  productId: number;
}
