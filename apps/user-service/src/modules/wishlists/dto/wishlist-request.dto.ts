import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_INT4 } from '../../recipients/dto/create-recipient.dto';

export class AddWishlistItemDto {
  @ApiProperty({ example: 101, description: 'ID sản phẩm bên catalog-service' })
  @Type(() => Number)
  @IsInt({ message: 'productId phải là số nguyên' })
  @Min(1, { message: 'productId phải lớn hơn 0' })
  @Max(MAX_INT4, { message: 'productId vượt quá giới hạn cho phép' })
  productId: number;
}

export class EnableWishlistShareDto {
  @ApiProperty({
    example: 'Sinh nhật của Tú',
    required: false,
    description: 'Tiêu đề hiển thị cho khách khi mở link chia sẻ',
  })
  @IsOptional()
  @IsString()
  @MaxLength(150, { message: 'Tiêu đề tối đa 150 ký tự' })
  publicTitle?: string;
}
