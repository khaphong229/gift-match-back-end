import { ApiProperty } from '@nestjs/swagger';
import {
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';

export class SaveRecommendationDto {
  @ApiProperty({ example: 1, description: 'ID người dùng thực hiện lưu' })
  @IsInt()
  @Min(1)
  userId: number;

  @ApiProperty({ example: 1, description: 'ID người nhận quà' })
  @IsInt()
  @Min(1)
  recipientId: number;

  @ApiProperty({ example: 101, description: 'ID sản phẩm được gợi ý' })
  @IsInt()
  @Min(1)
  productId: number;

  @ApiProperty({
    example: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
    required: false,
    description: 'UUID phiên gợi ý nguồn gốc',
  })
  @IsOptional()
  @IsString()
  sessionId?: string;

  @ApiProperty({
    example: 1,
    required: false,
    description:
      'ID bản ghi matching_recommendation tương ứng (để đánh dấu đã lưu)',
  })
  @IsOptional()
  @IsInt()
  recommendationId?: number;

  @ApiProperty({
    example: 'Bộ quà Trà Thảo Mộc Đông Trùng Hạ Thảo Thượng Hạng',
    description: 'Tên sản phẩm lưu vết',
  })
  @IsString()
  @IsNotEmpty()
  productName: string;

  @ApiProperty({ example: 650000, description: 'Giá bán tại thời điểm lưu' })
  @IsNumber()
  @Min(0)
  price: number;

  @ApiProperty({
    example: 8.8,
    required: false,
    description: 'Điểm phù hợp đã được chấm',
  })
  @IsOptional()
  @IsNumber()
  matchScore?: number;
}
